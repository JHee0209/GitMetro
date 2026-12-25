// GET /api/github/org-repos?org=&page=  고른 조직의 공개 저장소 목록 (최근 작업 순)
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'orgrepos') };
