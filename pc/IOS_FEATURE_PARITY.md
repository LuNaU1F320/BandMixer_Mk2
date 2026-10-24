# PC와 iOS 기능 차이 — 2026-10-24

기준은 커밋 `8d8f540`의 PC/iOS 소스와 이번 PC 대기열 변경이다. iOS의 `Sources/`, `Resources/Bridge.js`, `Resources/Presentation.js` 및 `scripts/prepare.py`에서 참조하는 공유 웹을 확인했다. 다른 작업에서 수정 중인 Android 네이티브 코드는 구현 기준으로 사용하지 않았다. 아래는 소스 비교이며 iPhone 실기기와 Windows 청취의 동등성을 뜻하지 않는다.

## 이번에 구현한 대기열

| 동작 | PC 반영 |
|---|---|
| 여러 링크를 줄바꿈으로 한 번에 등록 | 전체 링크를 검증한 뒤 추가. 잘못된 링크가 있으면 부분 등록하지 않고 입력 유지 |
| 처리 중 추가·FIFO·단일 작업 | 현재 YouTube 곡 처리 중 추가 가능. 파일 분리/가져오기와 동시 실행 차단 |
| 실패한 곡 이후 진행 | 해당 곡을 실패로 남기고 다음 대기 곡 처리 |
| 재시도·삭제 | 실패/취소 곡 재시도, 대기/실패/취소 항목 삭제. 현재 처리/완료 항목 삭제 차단 |
| 취소 | 현재 작업 트리를 종료하고 다음 곡은 멈춤. 남은 대기 목록 보존 |
| 종료·재실행 | 라이브러리 폴더의 별도 `youtube-queue.json`에 저장. 재실행은 자동 시작하지 않고 재개/재시도 요구 |
| 등록 직후 종료 복구 | 곡 ID를 큐 ID로 유지. 이미 라이브러리에 등록된 ID는 복원에서 제외하여 중복 등록 방지 |

구현: `src-tauri/src/youtube_queue.rs`, `main.rs`, `jobs.rs`, `src/main.ts`. iOS 비교: `Sources/YouTubeSeparationQueue.swift`, `Sources/SeparationJobs.swift:171` 이후.

## 남은 기능 차이

| 우선순위 | 항목 | iOS 구현 | 현재 PC / 영향 |
|---|---|---|---|
| 높음 | 분리 청크 이어하기 | `SeparationResumeCache.swift`, `SeparationJobs.swift:63`: 입력/모델/청크 검증, 완료 PCM과 중첩 상태 복구 | `native/demucs_engine.cpp`는 매번 전체 추론. 완성 다운로드 재사용은 가능하지만 추론 재시작과 별개다. 긴 곡 중단 시 계산 손실 |
| 높음 | A–B 반복을 네이티브에서 처리 | `StemPlayer.swift:186`의 프레임 범위를 PCM 공급/재생 엔진에 전달 | `src/main.ts`의 `poll()`에서 약 60ms 간격 확인 후 `seek`. `document.hidden`이면 확인하지 않으므로 최소화/비활성 상태에서 구간 반복 유지가 다름 |
| 중간 | 지속 진단 기록 | `SeparationDiagnostics.swift`: 최근 두 작업, 메모리·단계·시간·중단 원인 표본 | PC는 작업 종료 때 요청/로그 폴더를 정리한다. 최근 작업 진단 기록 및 메모리 추이 보관 없음 |
| 중간 | 메모리에 따른 실행 보호 | `BandMixerUsesMemoryProtection`, `SeparationJobs.swift`, `StemPlayer.swift`: 저메모리 모드와 분리 중 재생 준비 차단 | PC는 ORT arena/pattern 비활성화와 4스레드 고정. 기기 RAM에 따른 정책 없음. 네이티브 전환 예비 피크 2525.55MiB이며 긴 곡 피크는 미검증 |
| 중간 | 중단한 전송/부분 다운로드 복구 | `BackgroundAudioDownloads.swift`: 시스템 전송 ID/메타데이터를 보관하고 재연결. `YouTubeDownload.swift`는 주소 해석 재시도 | PC는 완성 캐시를 검증·재사용하지만 불완전 캐시는 다음 시도 전에 삭제. yt-dlp 자체 재시도와 앱 재실행 후 전송 이어하기는 구분 |
| 중간 | 커버 정규화·선택적 오류 처리 | `CoverArtwork.swift`: 최대 1024픽셀 JPEG로 변환하고 선택적 커버 다운로드 실패는 분리 실패와 격리 | PC의 수동 커버는 JPG/PNG 원본 복사이며 축소 변환이 없다. 다운로드는 썸네일 처리까지 한 yt-dlp 명령으로 실행해 별도 커버 실패 격리 경로가 없음 |
| 정책 차이 | 사용자 취소 시 캐시 정리 | `SeparationJobs.swift`: 사용자 취소는 해당 다운로드/이어하기 자료 삭제. 다른 대기 항목이 공유하는 자료는 보존 | 기존 PC 정책대로 취소한 완성 다운로드는 재시도용 보존. 큐에서 삭제할 때 다른 미완료 항목이 같은 영상을 참조하지 않으면 정리. 디스크 회수 시점이 다름 |
| 플랫폼 전용 | iOS 잠금/시스템 백그라운드 작업·오디오 경로 중단 | BGContinuedProcessingTask, background URLSession, AVAudioSession 알림 | Windows 최소화 실행·작업 프로세스 격리가 대응 구조. iOS API 부재 자체를 PC 기능 누락으로 계산하지 않음 |

## YouTube 다운로드의 별도 확인 항목

- 현재 PC 번들은 `yt-dlp.exe`를 포함하지만 지원 JavaScript 런타임을 별도로 동봉·지정하지 않는다. 격리 테스트의 잘못된 캐시로 외부 추출 경로에 들어간 실패 실행에서 yt-dlp가 `No supported JavaScript runtime could be found` 경고를 냈다. 이는 모든 영상의 다운로드 실패를 증명하지 않지만, 새 PC 설치 환경의 실제 YouTube 추출은 아직 통과한 것으로 보고할 수 없다.
- 대기열 통합 검사는 완성 캐시에 넣은 합성 FLAC으로 실행한다. 네트워크 추출 호환성·서명/도전 처리·서비스 변경 대응은 이 검사에 포함하지 않는다. 지원 런타임 동봉 여부와 실제 공개 테스트 영상의 다운로드를 별도로 검증해야 한다.
- Windows에서 영상 ID만 대소문자가 다른 두 캐시는 현재 디렉터리 이름이 충돌할 수 있다. 원래 단일 작업 구현에도 있는 경로 정책이며 이번 대기열 구현으로 해결하지 않았다. 통합 테스트는 충돌하지 않는 ID를 사용한다.

## 공통 기능과 의도된 차이

- 양쪽 모두 라이브러리·곡 선택/이름 수정/삭제·커버·파트 볼륨/뮤트·마스터·속도·전체 반복·탐색·테마가 있다. UI 제공 여부와 네이티브 브리지 존재를 구분했다.
- iOS의 `updateFourthLabel`은 네이티브 명령/브리지에는 있지만 현재 공유 UI에 편집 호출이 없다. 따라서 일반 사용자 기능의 PC 누락으로 확정하지 않았다.
- PC의 HTDemucs FP32/MP3와 iOS의 SCNet/AAC는 승인된 플랫폼 차이다. 모델이나 저장 형식 통일은 이번 대기열 수정에 포함하지 않는다.
- 이번에는 대기열을 구현하고 나머지 차이를 조사했다. 위의 높은 우선순위부터 후속 구현 범위를 결정할 수 있다. 새 JSON은 기존 `library.json` 스키마나 완료 곡을 변환하지 않는다.
