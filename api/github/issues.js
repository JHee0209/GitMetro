// GET /api/github/issues?owner=&repo=&page=  로그인 사용자 토큰으로 이슈 · PR 목록을 조회한다.
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'issues') };
