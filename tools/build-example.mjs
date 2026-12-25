// 예시 노선도만 담은 HTML 파일 하나를 만든다 (포트폴리오 등 다른 사이트에 그대로 올리는 용도).
// GitHub를 조회하지 않고, 로그인 서버도 묻지 않는다.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// 로고 · 「내 저장소로 보기」가 가리킬 서비스 주소. 운영 주소를 코드에 박지 않고 실행할 때 받는다.
// node tools/build-example.mjs [출력 경로] --home=https://서비스주소/   (또는 환경변수 APP_BASE_URL)
const homeArg = process.argv.find((a) => a.startsWith('--home='));
const HOME = new URL(homeArg ? homeArg.slice(7) : (process.env.APP_BASE_URL || 'https://gitmetro.vercel.app/')).origin + '/';
const outArg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const out = outArg || path.join(ROOT, 'dist', 'issuro-example.html');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

let html = read('index.html');
const scripts = [...html.matchAll(/<script defer src="([^"]+)"><\/script>\n?/g)].map((m) => m[1]);
html = html.replace(/<script defer src="[^"]+"><\/script>\n?/g, '');
// 스크립트 안의 </script> 문자열이 HTML을 끊지 않게
const safe = (code) => code.replace(/<\/script/gi, '<\\/script');
html = html.replace('<link rel="stylesheet" href="css/style.css">', () => `<style>\n${read('css/style.css')}\n</style>`);
html = html.replace(/<title>[^<]*<\/title>/, '<title>예시 노선도 | IssuRO</title>');
html = html.replace(/href="\/"/g, `href="${HOME}"`);
const boot = `<script>window.GITMETRO_EXAMPLE=true;window.GITMETRO_HOME=${JSON.stringify(HOME)};</script>\n`;
const body = scripts.map((s) => `<script>\n${safe(read(s))}\n</script>`).join('\n');
html = html.replace('</body>', () => `${boot}${body}\n</body>`);
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(out, (Buffer.byteLength(html) / 1024).toFixed(0) + 'KB', scripts.length + ' scripts');
