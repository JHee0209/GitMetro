// GET /api/github/installs  (GitHub App 방식) 로그인한 사람이 볼 수 있는 IssuRO 설치 목록 (계정 · 조직)
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'installs') };
