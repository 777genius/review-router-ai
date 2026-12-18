#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <unistd.h>

/* Synthetic executable used only by the disposable CI isolation test. */
int main(void) {
  gid_t groups[8];
  int count = getgroups(8, groups);
  const char *key = getenv("OPENAI_API_KEY");
  const char *host_secret = key ? strchr(key, ':') : NULL;
  if (getuid() != 65534 || getgid() != 65534 || count != 1 ||
      groups[0] != 65534 || getenv("CI_JOB_TOKEN") != NULL ||
      !host_secret || access(host_secret + 1, F_OK) == 0 ||
      access("/proc/1/environ", F_OK) == 0 ||
      access("/usr/sbin/chroot", F_OK) == 0 || setuid(0) == 0 ||
      chroot(".") == 0)
    return 1;
  /* Drain the synthetic prompt so the parent does not encounter EPIPE. */
  char buffer[4096];
  while (read(STDIN_FILENO, buffer, sizeof(buffer)) > 0) {}
  if (strncmp(key, "symlink:", 8) == 0)
    return symlink("/schema.json", "/work/review-model-output.json") != 0;
  FILE *output = fopen("/work/review-model-output.json", "w");
  if (!output) return 2;
  fputs("{\"protocolVersion\":1,\"summaryMarkdown\":\"Isolated probe\",\"findings\":[]}", output);
  return fclose(output) != 0;
}
