// GET /api/github/branches?owner=&repo=&page=  로그인 사용자 토큰으로 브랜치 목록을 조회한다.
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'branches') };
