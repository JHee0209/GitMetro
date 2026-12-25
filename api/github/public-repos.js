// GET /api/github/public-repos?page=  로그인한 사람 계정의 공개 저장소 (설치 없이 볼 수 있는 것, 최근 작업 순)
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'pubrepos') };
