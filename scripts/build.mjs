// Build do Vercel. O mesmo repositório publica dois sites:
//  - app.nox4.com.br   (padrão)                  -> vite build
//  - admin.nox4.com.br (NOX4_BUILD_TARGET=admin) -> só o painel de administração
// O vercel.json é o mesmo nos dois projetos; quem escolhe é a variável de ambiente.
import { execSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';

const target = (process.env.NOX4_BUILD_TARGET || 'app').trim();
if (target === 'admin') {
  execSync('vite build --mode admin', { stdio: 'inherit' });
  // O vercel.json reescreve tudo para /index.html.
  renameSync('dist/admin.html', 'dist/index.html');
  // Arquivos do app que não fazem sentido no admin.
  for (const f of ['sw.js', 'manifest.webmanifest', 'offline.html', 'ajuda.html', 'contrato.html']) {
    if (existsSync(`dist/${f}`)) rmSync(`dist/${f}`);
  }
} else {
  execSync('vite build', { stdio: 'inherit' });
}
