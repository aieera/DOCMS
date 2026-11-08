#!/usr/bin/env bash
# Make a local certificate authority and a server certificate for the :3000
# web server, so a LAN deployment can run HTTPS without a public CA. The output
# goes to SEDOC_TLS_DIR (default ~/.local/share/sedoc/tls), outside the repo.
#
# Usage: scripts/gen-local-tls.sh [extra-host-or-ip ...]
#   SANs are always localhost, 127.0.0.1 and 192.168.70.22 (override the last
#   with SEDOC_TLS_LAN_IP). Extra arguments are added, so a second name is
#   scripts/gen-local-tls.sh sedoc.lan 10.0.0.5
#
# The CA is kept across runs, so re-running reissues the server certificate
# without every browser having to trust a new CA. Delete ca.key to start over.
# ca.key signs anything those browsers will accept: keep it off shared disks.
#
# Then follow "HTTPS on :3000" in docs/runbooks/06-session-cookies-csrf.md.
set -euo pipefail

DIR=${SEDOC_TLS_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/sedoc/tls}
LAN_IP=${SEDOC_TLS_LAN_IP:-192.168.70.22}
CA_DAYS=3650
# Browsers refuse a leaf that lives longer than 825 days.
SERVER_DAYS=825

is_ip() { [[ $1 =~ ^[0-9]+(\.[0-9]+){3}$ || $1 == *:* ]]; }

sans="DNS:localhost,IP:127.0.0.1,IP:$LAN_IP"
for host in "$@"; do
  if is_ip "$host"; then sans+=",IP:$host"; else sans+=",DNS:$host"; fi
done

umask 077
mkdir -p "$DIR"

if [[ ! -s "$DIR/ca.key" ]]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$DIR/ca.key"
  openssl req -x509 -new -sha256 -key "$DIR/ca.key" -days "$CA_DAYS" \
    -subj "/O=SeDoc Local/CN=SeDoc Local CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$DIR/ca.pem"
  echo "new CA: $DIR/ca.pem"
fi

openssl ecparam -name prime256v1 -genkey -noout -out "$DIR/server.key"
openssl req -new -sha256 -key "$DIR/server.key" -subj "/O=SeDoc Local/CN=$LAN_IP" -out "$DIR/server.csr"
extfile=$(mktemp)
trap 'rm -f "$extfile" "$DIR/server.csr" "$DIR/ca.srl"' EXIT
cat > "$extfile" <<CONF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=$sans
CONF
openssl x509 -req -sha256 -days "$SERVER_DAYS" -in "$DIR/server.csr" \
  -CA "$DIR/ca.pem" -CAkey "$DIR/ca.key" -CAcreateserial \
  -extfile "$extfile" -out "$DIR/server.pem" 2>/dev/null
chmod 644 "$DIR/ca.pem" "$DIR/server.pem"

openssl verify -CAfile "$DIR/ca.pem" "$DIR/server.pem" >/dev/null

cat <<DONE
server certificate: $DIR/server.pem
SANs: $sans
expires: $(openssl x509 -in "$DIR/server.pem" -noout -enddate | cut -d= -f2)

Add to web/.env, then restart the web server:
  SEDOC_WEB_TLS_CERT=$DIR/server.pem
  SEDOC_WEB_TLS_KEY=$DIR/server.key

Import $DIR/ca.pem as a trusted root on each client machine.
DONE
