// GET /api/github/repos?page=  로그인 사용자가 볼 수 있는 공개 저장소 목록 (최근 작업 순)
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'repos') };
