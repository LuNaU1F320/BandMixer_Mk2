export function briefError(detail: string): string {
  const first = detail.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '음원 처리에 실패했습니다.';
  return first.length > 80 ? `${first.slice(0, 79)}…` : first;
}

// Keep the dismissed key until a different state arrives; polling must not revive it.
export class TimedNotice {
  private key = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  dismissed = false;
  constructor(private readonly expire: () => void) {}
  update(key: string) {
    if (key === this.key) return;
    clearTimeout(this.timer);
    this.key = key;
    this.dismissed = false;
    if (key) this.timer = setTimeout(() => { this.dismissed = true; this.expire(); }, 10000);
  }
}

export function jobPresentation(job: {active: boolean; stage: string; detail: string}) {
  const titles: Record<string, string> = {
    starting: '작업 준비 중', importing: '음원 준비 중', youtube: '유튜브 음원 확인 중',
    downloading: '유튜브 음원 다운로드 중', decoding: '음원 처리 중', loading: '음원 분리 준비 중',
    separating: '음원 분리 중', inferencing: '음원 분리 중', writing: '음원 저장 중',
    converting: '음원 변환 중', complete: '작업 완료', completed: '작업 완료',
    failed: '작업 실패', error: '작업 실패', cancelled: '작업 취소'
  };
  const terminal = !job.active && ['failed', 'error', 'cancelled'].includes(job.stage);
  return {title: titles[job.stage] || '음원 처리 중', terminal,
    detail: terminal ? briefError(job.detail) : job.active && job.detail.includes('화면을 유지해 주세요') ? '화면을 유지해 주세요.' : ''};
}
