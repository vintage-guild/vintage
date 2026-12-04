#!/usr/bin/env sh
# lefthook (2.2.2, Windows) builds this script's own invocation as an
# unquoted `sh -c "bash '<script>' <args>"` string, so a hook argument with
# spaces (this repo's directory has one) arrives in $1 truncated at the
# first space instead of whole. git always writes the proposed commit
# message to COMMIT_EDITMSG before running this hook, so read that path
# directly rather than trust $1.
exec pnpm exec commitlint --edit "$(git rev-parse --git-path COMMIT_EDITMSG)"
