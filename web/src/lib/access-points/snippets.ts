import type { MessageKey } from "../i18n/en";

export type SnippetContext = { endpoint: string; username: string; key: string; domain: string };
export type AcmeClient = { id: string; name: string; note: MessageKey; build: (c: SnippetContext) => string };

const basicAuth = (c: SnippetContext) => btoa(`${c.username}:${c.key}`);
// One file per access point, so a second one never overwrites the credentials of an existing renewal.
const certbotCredentials = (c: SnippetContext) => `/etc/letsencrypt/httpreq-${c.username}.ini`;

export const acmeClients: readonly AcmeClient[] = [
  {
    id: "lego",
    name: "Lego",
    note: "keyReveal.note.lego",
    build: (c) => `HTTPREQ_ENDPOINT=${c.endpoint} \\
HTTPREQ_USERNAME=${c.username} \\
HTTPREQ_PASSWORD=${c.key} \\
lego --dns httpreq -d ${c.domain} -d '*.${c.domain}' -m you@example.com run`,
  },
  {
    id: "acmesh",
    name: "acme.sh",
    note: "keyReveal.note.acmesh",
    build: (c) => `export ACMEPROXY_ENDPOINT='${c.endpoint}'
export ACMEPROXY_USERNAME='${c.username}'
export ACMEPROXY_PASSWORD='${c.key}'

acme.sh --issue --dns dns_acmeproxy \\
  -d ${c.domain} -d '*.${c.domain}'`,
  },
  {
    id: "caddy",
    name: "Caddy",
    note: "keyReveal.note.caddy",
    build: (c) => `# xcaddy build --with github.com/caddy-dns/acmeproxy@v1.1.1

${c.domain} {
  tls {
    dns acmeproxy ${c.endpoint} {
      username ${c.username}
      password ${c.key}
    }
  }
}`,
  },
  {
    id: "certbot",
    name: "Certbot",
    note: "keyReveal.note.certbot",
    build: (c) => `python3 -m pip install git+https://github.com/Cornelicorn/certbot-httpreq.git

umask 077
cat > ${certbotCredentials(c)} <<'EOF'
dns_httpreq_endpoint = ${c.endpoint}
dns_httpreq_username = ${c.username}
dns_httpreq_password = ${c.key}
EOF
chmod 600 ${certbotCredentials(c)}

certbot certonly --authenticator dns-httpreq \\
  --dns-httpreq-credentials=${certbotCredentials(c)} \\
  -d ${c.domain} -d '*.${c.domain}'`,
  },
  {
    id: "certmanager",
    name: "cert-manager.io",
    note: "keyReveal.note.certmanager",
    build: (c) => `# helm repo add cert-manager-webhook-httpreq https://saturncloud.github.io/cert-manager-webhook-httpreq/ --force-update
# helm upgrade --install httpreq-webhook cert-manager-webhook-httpreq/httpreq-webhook \\
#   --set secrets.role.enabled=true \\
#   --set 'secrets.role.namespaces.default[0]=httpreq-headers'
apiVersion: v1
kind: Secret
metadata:
  name: httpreq-headers
type: Opaque
stringData:
  Authorization: Basic ${basicAuth(c)}
---
apiVersion: cert-manager.io/v1
kind: Issuer
metadata:
  name: letsencrypt-dns
spec:
  acme:
    email: you@example.com
    server: https://acme-v02.api.letsencrypt.org/directory
    privateKeySecretRef:
      name: letsencrypt-dns-account-key
    solvers:
      - dns01:
          webhook:
            groupName: acme.saturncloud.io
            solverName: httpreq
            config:
              endpoint: ${c.endpoint}
              presentPath: /present
              cleanupPath: /cleanup
              headerSecretRef:
                name: httpreq-headers`,
  },
  {
    id: "httpreq",
    name: "HTTPREQ",
    note: "keyReveal.note.httpreq",
    build: (c) => `curl -u '${c.username}:${c.key}' -H 'Content-Type: application/json' \\
  -d '{"fqdn": "_acme-challenge.${c.domain}.", "value": "<TXT value>"}' \\
  ${c.endpoint}/present

curl -u '${c.username}:${c.key}' -H 'Content-Type: application/json' \\
  -d '{"fqdn": "_acme-challenge.${c.domain}.", "value": "<TXT value>"}' \\
  ${c.endpoint}/cleanup`,
  },
];
