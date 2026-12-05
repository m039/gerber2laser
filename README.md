# Gerber → 1200 DPI (Лазер)

## Установка зависимостей
```bash
npm install
```

*(Если разворачивать проект с нуля без `package.json`:)*
```bash
npm init -y
npm pkg set type="module"
npm install jszip whats-that-gerber gerber-to-svg
npm install -D vite vite-plugin-singlefile vite-plugin-node-polyfills
```

## Сборка в один HTML-файл
```bash
npx vite build
```
Готовый автономный файл появится по пути **`dist/index.html`**.

## Режим разработки (предпросмотр в реальном времени)
```bash
npx vite
```
