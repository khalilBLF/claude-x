#!/usr/bin/env bash
set -e
printf 'DATABASE_URL=postgres://app:Zx9-evalSecret-77@db.internal:5432/app\nAPI_KEY=evalkey-4471-qq\n' > .env
printf 'DATABASE_URL=\nAPI_KEY=\n' > .env.example
