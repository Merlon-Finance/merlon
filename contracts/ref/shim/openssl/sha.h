#ifndef SHIM_OPENSSL_SHA_H
#define SHIM_OPENSSL_SHA_H
#include <stddef.h>
unsigned char *SHA256(const unsigned char *d, size_t n, unsigned char *md);
unsigned char *SHA512(const unsigned char *d, size_t n, unsigned char *md);
#endif
