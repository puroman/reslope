/*
 * Runs PostgreSQL for one library, and never leaves it running without the app.
 *   keeper <lock file> <data directory> <postgres> [arguments of postgres...]
 * Standard input is a pipe of the app. When it ends, however the app ended, the database stops.
 * Every process of the database inherits the lock. So if the lock is free, none of them lives, and a postmaster.pid is left over.
 * A second lock, <lock file>.keeper, is only the keeper's. If that one is taken, another app has the library open, and its database stays alone.
 */
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static volatile sig_atomic_t asked;
static void ask(int number) { (void)number; asked = 1; }
static long now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000 + t.tv_nsec / 1000000; }

/* Waits, and says whether the app is gone or has asked for the end. Nothing is ever written to the pipe. */
static int app_gone(int wait) {
  struct pollfd in = { .fd = 0, .events = POLLIN };
  char byte;
  if (!asked && poll(&in, 1, wait) > 0 && read(0, &byte, 1) == 0) asked = 1;
  else if (asked) usleep(wait * 1000);
  return asked;
}

/* Line 1 of postmaster.pid is the process, line 8 its state. */
static pid_t read_pid(const char *path, char *state, size_t size) {
  FILE *file = fopen(path, "r");
  char line[1100];
  pid_t pid = 0;
  state[0] = 0;
  if (!file) return 0;
  for (int number = 1; fgets(line, sizeof line, file); number++) {
    if (number == 1) pid = (pid_t)atol(line);
    if (number == 8) snprintf(state, size, "%.*s", (int)strcspn(line, " \n"), line);
  }
  fclose(file);
  return pid;
}

int main(int count, char **values) {
  if (count < 4) return 64;
  char pid_file[1100], state[32];
  snprintf(pid_file, sizeof pid_file, "%s/postmaster.pid", values[2]);
  struct sigaction action = { .sa_handler = ask };
  sigaction(SIGTERM, &action, NULL); sigaction(SIGINT, &action, NULL); sigaction(SIGHUP, &action, NULL);
  signal(SIGPIPE, SIG_IGN);

  char keeper_file[1100];
  snprintf(keeper_file, sizeof keeper_file, "%s.keeper", values[1]);
  int keeper = open(keeper_file, O_RDWR | O_CREAT | O_CLOEXEC, 0600);
  if (keeper < 0) { perror("keeper: lock"); return 1; }
  for (long start = now(); flock(keeper, LOCK_EX | LOCK_NB);) {
    if (errno != EWOULDBLOCK && errno != EINTR) { perror("keeper: lock"); return 1; }
    if (now() - start > 6000) { fprintf(stderr, "keeper: another app has this library open\n"); return 75; }
    if (app_gone(100)) return 0;
  }

  /* Not close-on-exec: the database keeps it. */
  int lock = open(values[1], O_RDWR | O_CREAT, 0600);
  if (lock < 0) { perror("keeper: lock"); return 1; }
  for (long start = now(); flock(lock, LOCK_EX | LOCK_NB);) {
    if (errno != EWOULDBLOCK && errno != EINTR) { perror("keeper: lock"); return 1; }
    /* An earlier database of this library still runs, because its keeper was killed. The lock says that the file is about it. */
    long waited = now() - start;
    pid_t old = read_pid(pid_file, state, sizeof state);
    if (waited > 20000) { fprintf(stderr, "keeper: the earlier database does not stop\n"); return 1; }
    if (old > 1) kill(old, waited > 10000 ? SIGQUIT : SIGINT);
    if (app_gone(100)) return 0;
  }
  if (unlink(pid_file) == 0) fprintf(stderr, "keeper: removed the postmaster.pid of a database that is gone\n");

  pid_t child = fork();
  if (child < 0) { perror("keeper: fork"); return 1; }
  if (!child) {
    setsid();
    int none = open("/dev/null", O_RDWR);
    dup2(none, 0); dup2(2, 1);
    if (none > 2) close(none);
    signal(SIGTERM, SIG_DFL); signal(SIGINT, SIG_DFL); signal(SIGHUP, SIG_DFL); signal(SIGPIPE, SIG_DFL);
    execv(values[3], values + 3);
    perror("keeper: postgres");
    _exit(127);
  }
  long stopping = 0;
  for (int ready = 0, status;;) {
    if (waitpid(child, &status, WNOHANG) == child) return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
    if (!ready && read_pid(pid_file, state, sizeof state) == child && !strcmp(state, "ready")) { ready = 1; puts("ready"); fflush(stdout); }
    if (!app_gone(ready ? 200 : 10)) continue;
    /* Fast: ends the sessions and writes a checkpoint. Then immediate: the next start replays the log. */
    long waited = stopping ? now() - stopping : 0;
    if (!stopping) { stopping = now(); kill(child, SIGINT); }
    else if (waited > 20000) kill(child, SIGKILL);
    else if (waited > 10000) kill(child, SIGQUIT);
  }
}
