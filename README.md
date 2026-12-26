# PinSaver

Aplicación web para analizar enlaces públicos de Pinterest, identificar imágenes o
videos y ofrecer sus resoluciones disponibles para descarga.

## Publicar la página web

[![Desplegar en Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Bucefal0/pinsaver)

Pulsa el botón, inicia sesión en Render y confirma el despliegue. Render creará una
dirección pública como `https://pinsaver-xxxx.onrender.com`; desde esa página se
pega el enlace y se realiza todo el proceso sin usar GitHub Actions ni la terminal.

## Requisitos

- Node.js 20 o superior
- El pin debe ser público y el contenido debe poder visualizarse sin iniciar sesión

## Uso

### Desde GitHub Actions (alternativa)

1. Abre la pestaña **Actions** del repositorio.
2. Selecciona **Descargar pin**.
3. Pulsa **Run workflow**.
4. Pega el enlace público de Pinterest y confirma con **Run workflow**.
5. Cuando termine, entra en la ejecución y descarga el archivo desde **Artifacts**.

GitHub selecciona automáticamente la mejor resolución disponible. El archivo se
conserva durante 7 días.

### En tu computadora

```bash
npm start
```

Abre [http://localhost:3000](http://localhost:3000), pega un enlace de
`pinterest.com` o `pin.it`, elige una resolución y descarga el archivo.

Para usar otro puerto:

```bash
PORT=8080 npm start
```

## Pruebas

```bash
npm test
```

## Notas

- No se almacenan enlaces ni archivos.
- Pinterest puede cambiar sus páginas o restringir el acceso; en ese caso el pin
  no podrá analizarse.
- Descarga solo contenido que tengas permiso o derecho a guardar.
