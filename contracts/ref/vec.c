/* Cross-check harness around the official xmss-reference code (XMSS-SHA2_10_256).
 *   vec gen            -> prints pk, then "sig <msg> <signature>" lines from the reference signer
 *   vec open <pk> <msg> <sig> -> prints "ok" or "fail" from the reference verifier
 * All values are hex. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "xmss-reference/params.h"
#include "xmss-reference/xmss.h"

static void hex(const unsigned char *b, unsigned long long n) {
  for (unsigned long long i = 0; i < n; i++) printf("%02x", b[i]);
}

static unsigned long long unhex(const char *s, unsigned char *out) {
  unsigned long long n = strlen(s) / 2;
  for (unsigned long long i = 0; i < n; i++) sscanf(s + 2 * i, "%2hhx", &out[i]);
  return n;
}

int main(int argc, char **argv) {
  uint32_t oid;
  xmss_params p;
  if (xmss_str_to_oid(&oid, "XMSS-SHA2_10_256") || xmss_parse_oid(&p, oid)) return 2;

  if (argc >= 2 && strcmp(argv[1], "gen") == 0) {
    unsigned char *pk = malloc(XMSS_OID_LEN + p.pk_bytes);
    unsigned char *sk = malloc(XMSS_OID_LEN + p.sk_bytes);
    xmss_keypair(pk, sk, oid);
    printf("pk "); hex(pk, XMSS_OID_LEN + p.pk_bytes); printf("\n");
    /* sk = oid(4) || idx(4) || sk_seed || sk_prf || root || pub_seed; jump idx to cover odd/high leaves */
    unsigned int idxs[] = {0, 1, 2, 513, 777, 1023};
    for (int t = 0; t < 6; t++) {
      unsigned int idx = idxs[t];
      sk[4] = idx >> 24; sk[5] = idx >> 16; sk[6] = idx >> 8; sk[7] = idx;
      unsigned char m[32];
      for (int i = 0; i < 32; i++) m[i] = (unsigned char)(i * 7 + t * 31);
      unsigned char *sm = malloc(p.sig_bytes + 32);
      unsigned long long smlen;
      if (xmss_sign(sk, sm, &smlen, m, 32)) return 3;
      printf("sig "); hex(m, 32); printf(" "); hex(sm, p.sig_bytes); printf("\n");
      free(sm);
    }
    return 0;
  }

  if (argc == 5 && strcmp(argv[1], "open") == 0) {
    unsigned char pk[4 + 64], *msg = malloc(strlen(argv[3]) / 2 + 1), *sig = malloc(strlen(argv[4]) / 2 + 1);
    unhex(argv[2], pk);
    unsigned long long mlen = unhex(argv[3], msg), slen = unhex(argv[4], sig);
    unsigned char *sm = malloc(slen + mlen), *m = malloc(slen + mlen);
    memcpy(sm, sig, slen); memcpy(sm + slen, msg, mlen);
    unsigned long long outlen;
    int r = xmss_sign_open(m, &outlen, sm, slen + mlen, pk);
    printf(r == 0 ? "ok\n" : "fail\n");
    return 0;
  }
  fprintf(stderr, "usage: vec gen | vec open <pk> <msg> <sig>\n");
  return 1;
}
