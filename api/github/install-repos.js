// GET /api/github/install-repos?id=&page=  (GitHub App 방식) 설치마다 허용된 저장소 목록 (비공개 포함, 읽기 전용)
import { handleRepoList } from '../../server/proxy.js';

export default { fetch: (request) => handleRepoList(request, 'installrepos') };
