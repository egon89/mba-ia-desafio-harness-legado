#!/bin/sh
# Instala as dependências de uma pasta exatamente como estão no package-lock.json.
# Nunca `npm install`: ele reescreve o lockfile. Uso: deps.sh <pasta>
set -eu
cd "${1:?uso: deps.sh <pasta>}"
npm ci --no-audit --no-fund
