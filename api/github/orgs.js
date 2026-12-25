// GET /api/github/orgs  로그인 사용자가 공개로 속한 조직 목록
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'orgs') };
