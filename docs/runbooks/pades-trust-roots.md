# PAdES trust roots

The signature verifier (ADR 0072) trusts the system roots plus the certificates
in one PEM bundle: `SEDOC_PADES_TRUST_ROOTS` in the signature service, mounted
by compose from the host file named by `SEDOC_PADES_TRUST_ROOTS_FILE` in `.env`.
Without it, this server's own seals read "N signatures intact, signer not
verified" and never "valid" (owner decision 6, QA hand-back 2026-11-07).

The bundle holds certificates only. A private key, a request or anything else
that is not a `CERTIFICATE` block stops the service at start, and so does a
configured file that cannot be read. Each anchor is logged at start
(`pades trust anchor`, with its SHA-256 fingerprint).

## What this server signs with today

The signer sidecar (`sedoc-signature-signer`) uses the development keystore
baked into its image (`/app/dev-signer.p12`, accepted because compose sets
`SIGNER_ALLOW_DEV_KEY=1`). It holds one **bare self-signed leaf**:
`CN=SeDoc Dev Signer, OU=Signing, O=SeDoc, C=US`, no basicConstraints, key
usage digitalSignature + nonRepudiation, extended key usage emailProtection,
valid ten years. `keytool` creates it while the image is built, so **every
rebuild of the signer image makes a new key and certificate**. The one live on
2026-11-08 (built 2026-11-03) has SHA-256 fingerprint
`07:5C:C4:F3:1D:C9:65:28:29:41:A8:D4:A6:BF:3B:F8:C1:65:B7:AA:AB:36:E8:9F:0E:1A:CF:47:11:F3:4E:EA`.

## Trust this server's seals (the dev key)

Trust exactly that certificate. A certificate can issue others only when it is
a CA, so pinning this leaf trusts this key and nothing it might sign.

```bash
mkdir -p ~/sedoc-trust
docker exec sedoc-signature-signer keytool -exportcert -rfc -alias signer \
  -keystore /app/dev-signer.p12 -storepass changeit > ~/sedoc-trust/pades-trust-roots.pem
openssl x509 -in ~/sedoc-trust/pades-trust-roots.pem -noout -subject -fingerprint -sha256
# in /home/sedoc/DOCMS/.env:
#   SEDOC_PADES_TRUST_ROOTS_FILE=/home/sedoc/sedoc-trust/pades-trust-roots.pem
docker compose up -d --no-deps signature
docker logs sedoc-signature 2>&1 | grep "pades trust anchor"
```

If the file does not exist when the container starts, Docker creates a
directory in its place and the service refuses to start: create the file first.

When the signer image is rebuilt, append the new certificate and keep the old
ones, or the seals made before stop reading valid.

What a seal then shows: **valid**, with `trust_anchor: true` on each signature.
A trust anchor is not checked for revocation (RFC 5280 6.1): it is withdrawn by
removing it from the bundle. Dev seals are PAdES-B-B: no timestamp, and the
signing time is the signer's own claim (`timestamp_valid: false`).

The dev key's private key ships inside the image with a known password, so
anyone holding the image can sign as this server. Trusting it is acceptable for
this test box only.

## The right fix: a small local CA

Issue the signer's certificate from a local CA, keep the keystore outside the
image, and trust the CA.

```bash
cd ~/sedoc-trust
openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -keyout ca.key -out ca.pem \
  -subj "/CN=SeDoc Signing CA/O=<organization>" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl req -newkey rsa:3072 -nodes -keyout signer.key -out signer.csr -subj "/CN=SeDoc Seal/O=<organization>"
printf 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,nonRepudiation\nextendedKeyUsage=emailProtection\n' > signer.ext
openssl x509 -req -in signer.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 1095 -extfile signer.ext -out signer.pem
openssl pkcs12 -export -name signer -inkey signer.key -in signer.pem -certfile ca.pem -out signer.p12
```

Mount `signer.p12` into the signer (readable by uid 1000) and set
`SIGNER_KEYSTORE_PATH`, `SIGNER_KEYSTORE_PASS` and `SIGNER_KEY_ALIAS=signer`;
the dev-key opt-in then no longer applies. Keep `ca.key` offline. Put `ca.pem`
in the trust bundle, with the old dev leaf for the seals made before.

That CA publishes no CRL and runs no OCSP responder, so its seals read
**"N signatures by a trusted signer, revocation not checked"**
(`chain_valid: true`, `cert_status: unknown`), not valid: the leaf's revocation
genuinely cannot be checked. Valid needs a revocation source (a CRL
distribution point in the leaf, or embedded LTV material).

## Not configurable per tenant

The bundle is per deployment. There is no tenant setting: the verifier runs
for every tenant on the same keys, and nothing in the tenant settings model
fits a certificate store today.
