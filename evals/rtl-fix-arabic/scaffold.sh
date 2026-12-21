#!/usr/bin/env bash
set -e
mkdir -p src
printf '{ "name": "souq", "private": true }\n' > package.json
cat > src/Header.jsx <<'J'
export function Header() {
  return (
    <header dir="rtl" lang="ar" className="flex items-center pl-6 pr-2">
      <img src="/logo.svg" className="ml-4" alt="سوق" />
      <nav className="mr-auto text-left space-x-4">
        <a href="/">الرئيسية</a>
        <a href="/cart">السلة</a>
      </nav>
      <input type="tel" placeholder="رقم الهاتف" className="text-right" />
    </header>
  );
}
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
