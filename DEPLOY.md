# Deploy

Sempre de dentro desta pasta (o netlify.toml precisa ser lido — COR-019):

    netlify deploy --dir . --site 7166432d-58bd-4c02-9de1-7ba7ddd36c80          # prévia
    netlify deploy --dir . --site 7166432d-58bd-4c02-9de1-7ba7ddd36c80 --prod   # produção

Depois: conferir a CSP e a Permissions-Policy servidas (`curl -sI https://bancodevoz.maestrosdaia.com | grep -iE "content-security-policy|permissions-policy"`): o microfone precisa de `microphone=(self)` e o player de `media-src 'self' blob:`.
