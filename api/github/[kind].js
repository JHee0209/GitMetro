// GET /api/github/<이름>  GitHub 조회를 한 함수에서 처리한다.
// Vercel Hobby 요금제는 배포 하나에 함수를 12개까지만 허용해서, 주소마다 파일을 만들지 않고 이름으로 나눈다.
import { handleRepoList } from '../../server/proxy.js';
import { json } from '../../server/http.js';

const ROUTES = new Map([
  ['issues', 'issues'],              // ?owner=&repo=&page=  이슈 · PR
  ['branches', 'branches'],          // ?owner=&repo=&page=  브랜치
  ['repos', 'repos'],                // ?page=      내가 볼 수 있는 공개 저장소
  ['public-repos', 'pubrepos'],      // ?page=      내 계정의 공개 저장소 (설치 없이)
  ['orgs', 'orgs'],                  //             내가 속한 조직
  ['org-repos', 'orgrepos'],         // ?org=&page= 고른 조직의 공개 저장소
  ['installs', 'installs'],          //             GitHub App 설치 목록 (계정 · 조직)
  ['install-repos', 'installrepos'], // ?id=&page=  설치마다 허용된 저장소 (비공개 포함, 읽기 전용)
]);

export default {
  fetch(request) {
    const name = new URL(request.url).pathname.replace(/\/+$/, '').split('/').pop();
    const kind = ROUTES.get(name);
    return kind ? handleRepoList(request, kind) : json({ code: 'not_found' }, 404);
  },
};
