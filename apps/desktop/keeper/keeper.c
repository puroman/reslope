/*
 * Runs PostgreSQL for a library on this computer, and never leaves it running without the app.
 *
 *   keeper <data directory> [<postgres> [arguments of postgres...]]
 *
 * Without PostgreSQL it only stops what an earlier app has left, says "ready" and keeps everybody out until the app is gone, so that
 * the app can copy or replace the directory.
 *
 * Standard input is a pipe of the app. When it ends, however the app ended, the database stops. "ready" on standard output says
 * that the database answers. The keeper ends when the database has ended: with 0 after the app asked for it, with 75 if somebody
 * else has the library open, and otherwise with what the database ended with, also when it had to be ended by force.
 *
 * Two locks say who is there. They end with the last process that holds them, so they never need cleaning up.
 *   The data directory: the keeper takes it and every process of the database inherits it. If it is free, none of them lives, and
 *   a postmaster.pid is left over, even if its number belongs to another program by now.
 *   PG_VERSION, which PostgreSQL never writes again: only for the keeper. If it is taken, another app has the library open.
 *   If only the first one is taken, the keeper of that database was killed, and this one stops the database before it starts its own.
 *
 * PostgreSQL also writes its number beside its socket, and refuses to start if that belongs to another program by now. So the app
 * gives it a new folder for the socket at each start (-k). After "ready" nobody uses the older ones, and the app can remove them.
 * The folder that holds them belongs to one library only, or the app would remove the socket of another one that is running.
 *
 * It opens every file from the data directory, so it never puts a path together and no path can be too long for it.
 */
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <sys/select.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <libproc.h>
#define AWAKE CLOCK_UPTIME_RAW
#else
#define AWAKE CLOCK_MONOTONIC
#endif

enum { IN_USE = 75, WRONG_USE = 64, RIVAL_MS = 6000, FAST_MS = 10000, GIVE_UP_MS = 20000 };

static volatile sig_atomic_t gone;
static void leave(int number) { (void)number; gone = 1; }
static void wake(int number) { (void)number; }

static int failed(const char *what) { perror(what); return 1; }

/* Without the time that the computer sleeps, or a quit that spans it would use force at once. */
static long now(void) {
  struct timespec time;
  clock_gettime(AWAKE, &time);
  return (long)time.tv_sec * 1000 + time.tv_nsec / 1000000;
}

/* Waits for a signal, the end of the app or the time, whichever is first. Less than 0 is no limit. Signals arrive only here. */
static void rest(long ms) {
  struct timespec limit = { .tv_sec = ms / 1000, .tv_nsec = ms % 1000 * 1000000 };
  sigset_t none;
  fd_set in;
  char byte;
  sigemptyset(&none);
  FD_ZERO(&in);
  if (!gone) FD_SET(0, &in);
  /* The app never writes anything. An input that cannot be read is as good as ended. Only an error sets errno, the end does not. */
  ssize_t size = pselect(1, &in, NULL, NULL, ms < 0 ? NULL : &limit, &none);
  if (size > 0 && !(size = read(0, &byte, 1))) gone = 1;
  if (size < 0 && errno != EINTR) gone = 1;
}

/* Takes a lock without waiting. 1: taken, 0: somebody has it, -1: it cannot be locked. */
static int take(int file) {
  if (!flock(file, LOCK_EX | LOCK_NB)) return 1;
  return errno == EWOULDBLOCK || errno == EINTR ? 0 : -1;
}

/* The process in line 1 of postmaster.pid, or 0. Line 8 begins with "ready" once the database answers. */
static pid_t read_pid(int data, int *ready) {
  static const char word[] = "ready";
  char part[256];
  size_t matched = 0;
  long pid = 0;
  int line = 1, file = openat(data, "postmaster.pid", O_RDONLY | O_CLOEXEC);
  *ready = 0;
  if (file < 0) return 0;
  for (ssize_t size; (size = read(file, part, sizeof part)) > 0;)
    for (ssize_t at = 0; at < size; at++) {
      if (part[at] == '\n') line++;
      else if (line == 1 && part[at] >= '0' && part[at] <= '9' && pid < 100000000) pid = pid * 10 + (part[at] - '0');
      else if (line == 8 && matched < sizeof word - 1) matched = part[at] == word[matched] ? matched + 1 : sizeof word;
    }
  close(file);
  *ready = matched == sizeof word - 1;
  return (pid_t)pid;
}

/* Whether this process is the database of this directory. PostgreSQL works in it before it writes postmaster.pid. */
static int is_database(pid_t pid, int data) {
  struct stat here;
  if (pid <= 1 || fstat(data, &here)) return 0;
#ifdef __APPLE__
  struct proc_vnodepathinfo at;
  if (proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &at, sizeof at) != (int)sizeof at) return 0;
  return at.pvi_cdir.vip_vi.vi_stat.vst_dev == (uint32_t)here.st_dev && at.pvi_cdir.vip_vi.vi_stat.vst_ino == here.st_ino;
#else
  char path[40];
  struct stat at;
  snprintf(path, sizeof path, "/proc/%ld/cwd", (long)pid);
  return !stat(path, &at) && at.st_dev == here.st_dev && at.st_ino == here.st_ino;
#endif
}

/* First "fast": it ends the sessions and writes everything. Then "immediate": the next start repairs from the log. Then by force. */
static void stop(pid_t database, long waited) {
  kill(database, waited > GIVE_UP_MS ? SIGKILL : waited > FAST_MS ? SIGQUIT : SIGINT);
}

static void prepare_signals(void) {
  struct sigaction action = { .sa_handler = leave };
  sigset_t held;
  sigemptyset(&action.sa_mask);
  sigaction(SIGTERM, &action, NULL);
  sigaction(SIGINT, &action, NULL);
  sigaction(SIGHUP, &action, NULL);
  action.sa_handler = wake;
  sigaction(SIGCHLD, &action, NULL);
  action.sa_handler = SIG_IGN;
  sigaction(SIGPIPE, &action, NULL);
  sigemptyset(&held);
  sigaddset(&held, SIGTERM);
  sigaddset(&held, SIGINT);
  sigaddset(&held, SIGHUP);
  sigaddset(&held, SIGCHLD);
  sigprocmask(SIG_SETMASK, &held, NULL);
}

/* In the new process. Only the lock on the data directory goes with it, and errors go where those of the keeper go. */
static void become_database(char **values) {
  static char option[] = "-D";
  sigset_t none;
  int nothing = open("/dev/null", O_RDWR | O_CLOEXEC);
  if (nothing < 0 || dup2(nothing, 0) < 0 || dup2(2, 1) < 0) _exit(failed("keeper: /dev/null"));
  /* Away from the terminal of the app, whose Ctrl+C would reach the database before the keeper. */
  setsid();
  signal(SIGPIPE, SIG_DFL);
  sigemptyset(&none);
  sigprocmask(SIG_SETMASK, &none, NULL);
  /* keeper <data directory> <postgres> ... becomes <postgres> -D <data directory> ... */
  char *directory = values[1];
  values[0] = values[2];
  values[1] = option;
  values[2] = directory;
  execv(values[0], values);
  _exit(failed("keeper: postgres"));
}

int main(int count, char **values) {
  int ready, locked;
  if (count < 2) {
    fputs("keeper <data directory> [<postgres> [arguments of postgres...]]\n", stderr);
    return WRONG_USE;
  }
  /* Takes 0 to 2 if the app has closed one, or a lock would get its number and be lost in the new process. */
  for (int file = 0; file >= 0 && file < 3;) file = open("/dev/null", O_RDWR);
  /* What else the app had open is not for the keeper or the database. */
  long most = sysconf(_SC_OPEN_MAX);
  for (int file = 3; file < (most < 0 || most > 65536 ? 65536 : most); file++) close(file);
  prepare_signals();

  /* Without O_CLOEXEC: this is the lock that the database inherits. */
  int data = open(values[1], O_RDONLY | O_DIRECTORY);
  if (data < 0) return failed("keeper: data directory");
  int own = openat(data, "PG_VERSION", O_RDONLY | O_CLOEXEC);
  if (own < 0) return failed("keeper: PG_VERSION");

  /* For a moment it can be the keeper of an app that is just ending. */
  for (long start = now(); (locked = take(own)) != 1; rest(100)) {
    if (locked < 0) return failed("keeper: lock");
    if (gone) return 0;
    if (now() - start < RIVAL_MS) continue;
    fputs("keeper: another app has this library open\n", stderr);
    return IN_USE;
  }
  for (long start = now(); (locked = take(data)) != 1; rest(100)) {
    if (locked < 0) return failed("keeper: lock");
    if (gone) return 0;
    long waited = now() - start;
    if (waited > GIVE_UP_MS + FAST_MS) {
      fputs("keeper: the earlier database does not stop\n", stderr);
      return 1;
    }
    /* If its first process is gone already, the others end by themselves, and the number can be anybody's. */
    pid_t old = read_pid(data, &ready);
    if (is_database(old, data)) stop(old, waited);
  }
  if (is_database(read_pid(data, &ready), data)) {
    fputs("keeper: this library is open in a database that no app has started\n", stderr);
    return IN_USE;
  }
  if (unlinkat(data, "postmaster.pid", 0) && errno != ENOENT) return failed("keeper: postmaster.pid");
  if (count == 2) {
    puts("ready");
    fflush(stdout);
    while (!gone) rest(-1);
  }
  if (gone) return 0;

  pid_t database = fork();
  if (database < 0) return failed("keeper: fork");
  if (!database) become_database(values);

  long asked = 0;
  for (int answers = 0, status;;) {
    if (waitpid(database, &status, WNOHANG) == database) {
      if (WIFEXITED(status)) return WEXITSTATUS(status);
      /* Asked in its first moments, before it listens to signals, it just ends. It has not written anything yet. */
      return asked && WTERMSIG(status) == SIGINT ? 0 : 128 + WTERMSIG(status);
    }
    if (!answers && read_pid(data, &ready) == database && ready) {
      answers = 1;
      puts("ready");
      fflush(stdout);
    }
    if (gone) {
      if (!asked) asked = now();
      stop(database, now() - asked);
    }
    rest(gone ? 100 : answers ? -1 : 10);
  }
}
