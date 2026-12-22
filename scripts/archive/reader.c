/* SPDX-License-Identifier: MIT */
/*
 * reader <archive> <max files> <max bytes per file> <max bytes in total> <zip|rar|7z|tar|tar.gz>
 *
 * Reads an archive that nobody has checked, so it runs as a process of its own with limits on time and
 * memory, and writes no files. Each entry goes to stdout as:
 *
 *   1 byte    'D' for a directory, 'F' for a file
 *   4 bytes   length of the name     (big-endian)
 *   8 bytes   length of the content  (big-endian, 0 for a directory)
 *   the name, then the content
 *
 * src/lib/archives checks every name. On any problem the reason goes to stderr and the exit code is 1.
 */
#include <archive.h>
#include <archive_entry.h>
#include <locale.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>

enum { NAME_BYTES = 1024, BLOCK_BYTES = 64 * 1024, CPU_SECONDS = 90 };
#define MEMORY_BYTES (768UL * 1024 * 1024)

struct limits {
  uint64_t files, file_bytes, total_bytes;
};

static void refuse(const char *reason) {
  fprintf(stderr, "%s\n", reason);
  exit(1);
}

/* The parent is gone when a write fails, so there is nobody left to tell. */
static void put(const void *bytes, size_t length) {
  if (fwrite(bytes, 1, length, stdout) != length) exit(1);
}

static void put_header(char type, size_t name_length, uint64_t size) {
  unsigned char header[13] = { (unsigned char)type };
  for (int i = 0; i < 4; i++) header[4 - i] = (unsigned char)(name_length >> (8 * i));
  for (int i = 0; i < 8; i++) header[12 - i] = (unsigned char)(size >> (8 * i));
  put(header, sizeof header);
}

static void limit_process(void) {
  const struct rlimit cpu = { CPU_SECONDS, CPU_SECONDS };
  setrlimit(RLIMIT_CPU, &cpu);
#ifdef __linux__
  const struct rlimit memory = { MEMORY_BYTES, MEMORY_BYTES };
  setrlimit(RLIMIT_AS, &memory);
#endif
}

static int is_format(int format, const char *name) {
  if (!strcmp(name, "zip")) return format == ARCHIVE_FORMAT_ZIP;
  if (!strcmp(name, "7z")) return format == ARCHIVE_FORMAT_7ZIP;
  if (!strcmp(name, "rar")) return format == ARCHIVE_FORMAT_RAR || format == ARCHIVE_FORMAT_RAR_V5;
  return format == ARCHIVE_FORMAT_TAR;
}

/* Only tar.gz may be compressed as a whole, and only once. A plain archive counts one filter: none. */
static void check_format(struct archive *input, const char *name) {
  const int gzip = !strcmp(name, "tar.gz");
  if (!is_format(archive_format(input) & ARCHIVE_FORMAT_BASE_MASK, name) || archive_filter_count(input) != 1 + gzip ||
      archive_filter_code(input, 0) != (gzip ? ARCHIVE_FILTER_GZIP : ARCHIVE_FILTER_NONE))
    refuse("Archive contents do not match the filename format");
}

static struct archive *open_input(const char *path) {
  struct archive *input = archive_read_new();
  if (!input) refuse("Cannot open archive (unsupported, encrypted or corrupt)");
  archive_read_support_filter_gzip(input);
  archive_read_support_format_tar(input);
  archive_read_support_format_zip(input);
  archive_read_support_format_7zip(input);
  archive_read_support_format_rar(input);
  archive_read_support_format_rar5(input);
  /* macOS would otherwise fold __MACOSX entries into the files they describe, and the parent has to see them. */
  if (archive_read_set_format_option(input, "zip", "mac-ext", NULL) != ARCHIVE_OK) refuse("Cannot configure ZIP metadata handling");
  if (archive_read_open_filename(input, path, BLOCK_BYTES) != ARCHIVE_OK) refuse("Cannot open archive (unsupported, encrypted or corrupt)");
  return input;
}

static const char *entry_name(struct archive_entry *entry) {
  const char *name = archive_entry_pathname_utf8(entry);
  if (!name) name = archive_entry_pathname(entry);
  if (!name || !*name || strlen(name) > NAME_BYTES) refuse("Invalid archive path");
  return name;
}

/* Copies one entry, and adds its size to `total`. The sizes in the archive are claims, so the bytes are counted too. */
static void copy_entry(struct archive *input, struct archive_entry *entry, const struct limits *limits, uint64_t *total) {
  if (archive_entry_is_encrypted(entry) > 0 || archive_entry_symlink(entry) || archive_entry_hardlink(entry))
    refuse("Encrypted or linked archive entries are unsupported");
  const int directory = archive_entry_filetype(entry) == AE_IFDIR;
  if (!directory && archive_entry_filetype(entry) != AE_IFREG) refuse("Special archive entries are unsupported");

  const char *name = entry_name(entry);
  const int64_t claimed = archive_entry_size(entry);
  if (claimed < 0 || (uint64_t)claimed > limits->file_bytes || (!directory && *total + (uint64_t)claimed > limits->total_bytes))
    refuse("Archive exceeds decompression limits");
  const uint64_t size = directory ? 0 : (uint64_t)claimed;
  put_header(directory ? 'D' : 'F', strlen(name), size);
  put(name, strlen(name));

  static char block[BLOCK_BYTES];
  uint64_t copied = 0;
  la_ssize_t length;
  while ((length = archive_read_data(input, block, sizeof block)) > 0) {
    copied += (uint64_t)length;
    *total += (uint64_t)length;
    if (copied > size || *total > limits->total_bytes) refuse("Archive exceeds actual output limits");
    put(block, (size_t)length);
  }
  if (length < 0 || copied != size) refuse("Corrupt archive entry");
}

int main(int argc, char **argv) {
  /* libarchive converts names with the locale. */
  setlocale(LC_ALL, "");
  if (argc != 6) refuse("Expected archive path, extraction limits and format");
  limit_process();
  const struct limits limits = { strtoull(argv[2], NULL, 10), strtoull(argv[3], NULL, 10), strtoull(argv[4], NULL, 10) };
  const char *format = argv[5];

  struct archive *input = open_input(argv[1]);
  struct archive_entry *entry;
  uint64_t entries = 0, total = 0;
  int result;
  while ((result = archive_read_next_header(input, &entry)) == ARCHIVE_OK) {
    check_format(input, format);
    /* Directories count too, so there may be twice as many entries as files. */
    if (++entries > 2 * limits.files) refuse("Too many archive entries");
    copy_entry(input, entry, &limits, &total);
  }
  if (result != ARCHIVE_EOF || archive_read_has_encrypted_entries(input) > 0) refuse("Corrupt, encrypted or incomplete archive");
  check_format(input, format);
  archive_read_free(input);
  return fflush(stdout) ? 1 : 0;
}
