/* Test-only deterministic randombytes for xmss-reference: SHA-256 counter stream from a fixed seed. */
#include <string.h>
#include "openssl/sha.h"
#include "../xmss-reference/randombytes.h"

static unsigned long long ctr = 0;

void randombytes(unsigned char *x, unsigned long long xlen) {
  unsigned char in[40] = "merlon-xmss-reference-test-vectors";
  unsigned char out[32];
  while (xlen > 0) {
    unsigned long long take = xlen < 32 ? xlen : 32;
    memcpy(in + 32, &ctr, 8);
    ctr++;
    SHA256(in, sizeof in, out);
    memcpy(x, out, take);
    x += take; xlen -= take;
  }
}
