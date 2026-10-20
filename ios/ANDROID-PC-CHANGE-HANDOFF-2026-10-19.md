# iOS 수정 내용 및 Android·PC 적용 안내

작성일: 2026-10-19. 현재 작업 트리 기준이며 새 설치 파일에 포함되었다는 뜻은 아니다.

## 적용 범위

- iOS: 승인한 화면 배치, 재생 위치/전체 반복 수정, 다운로드 보존, 단순 작업 표시, 오류 자동 숨김을 소스에 반영했다. iOS 컴파일·실기기 검증은 별도다.
- Android: iOS가 재사용하는 `android/app/src/main/assets/web/app.js`와 `app.css`의 변경은 Android 웹 화면에도 이미 포함된다. Android 네이티브 재생·다운로드 구현은 수정하지 않았다.
- PC: 이번 작업에서 코드를 변경하지 않았다. 아래 대응 위치에서 동작을 이식해야 한다.
- 저장 형식: 최종 네 파트는 FLAC. WAV 중간 저장을 추가하지 않았다. 모델·샘플레이트·DSP 계산 및 브리지 프로토콜은 이번 UI 단순화를 위해 변경하지 않았다.

## 기능별 변경과 이식 위치

| 항목 | 현재 iOS/공유 웹 변경 | Android/PC 적용 시 확인 |
|---|---|---|
| 재생 바 정지 | 공유 `app.js`: 터치/포인터 취소·종료·창 비활성화에서 탐색 표시 잠금을 해제. range의 max를 value보다 먼저 적용 | Android 공유 웹은 반영됨. PC `pc/src/main.ts`의 탐색 이벤트와 상태 갱신에서 같은 종료 경로 확인 |
| 표시 위치와 실제 소리 | `ios/Native/PlaybackRing.cpp`, `ios/Sources/StemPlayer.swift`: 샘플 위치 이력과 출력 지연으로 표시 위치 보정. `AppModel.swift`: common RunLoop에서 상태 전달 | Android `audio/MultiTrackPlayer.kt`와 PC 재생 구현에서 실제 출력 기준 위치·배속·출력 장치 지연 확인. iOS 구현을 API 확인 없이 그대로 복사하지 않기 |
| 전체 반복 끊김 | 반복 변경 시 엔진 정지/버퍼 재구성 없이 반복 정책 갱신. 이미 쌓인 다음 주기 샘플도 경계 검사 | Android `MultiTrackPlayer.kt`, PC 재생 명령 경로에서 반복 버튼이 seek/reload/reset을 일으키는지 검사 |
| 곡명 편집 | 좁은 화면에서 입력 한 줄, 아래 저장/취소 두 버튼 | Android·PC 화면 소유 CSS에 해당 규칙만 이식 |
| 구간 반복 | 모든 화면에서 설정 버튼·초기화·토글 한 줄. 중복 시간 문구 숨김, A/B 버튼 시간은 유지. 헤더와 핀 사이 최소 10px 확보 | iOS `Resources/Layout.css`. Android/PC는 해당 타임라인 규칙 이식. 숨긴 `#ab-status`는 JS 참조 때문에 DOM에서 삭제하지 않음 |
| 파트 카드 | iPad 세로는 1열 4개, 넓은 가로는 2열 2개. 높이 부족 시 세로 스크롤 | PC의 넓은 화면 배치까지 모바일 전체 CSS로 덮지 않기. Android는 회전·분할 화면 별도 확인 |
| 길게 누르기/탭 깜빡임 | 공유 JS는 입력 필드 외 선택/컨텍스트 메뉴 억제. iOS CSS는 callout·tap highlight 억제, `WebController.swift`는 링크 미리보기 비활성화 | Android에서 텍스트 입력·붙여넣기 유지 확인. PC의 마우스/키보드 상호작용은 유지 |
| 긴 라이브러리 제목 | 공유 JS/CSS: 실제 넘침 측정 후 CSS 왕복 스크롤. ResizeObserver로 크기 변화 반영. 짧은 제목 정지, 동작 줄이기 설정 존중 | Android 공유 웹은 반영됨. PC `main.ts`의 목록 생성과 해당 CSS에 제목 내부 span·넘침 측정·애니메이션을 함께 이식 |
| 선택 곡 삭제 버튼 | 공유 CSS: 선택 곡은 opacity 0.4로 상시 표시. 기존 삭제 확인 유지 | Android 공유 웹은 반영됨. PC 목록 선택 클래스에 같은 표시 정책 적용. 삭제 비활성화로 해석하지 않기 |
| 다운로드 보존 | `YouTubeSourceCache.swift`: 완료한 M4A를 `.downloads/<videoID>/`에 보관. 실패/재실행 후 동일 링크 재시도 시 복원. 곡 등록 성공 후 제거 | Android `separation/YouTubeDownloader.kt`, `SeparationService.kt`; PC `separation/worker.py`의 작업 임시 폴더 정리와 별도 캐시 경계 확인. 부분 다운로드·불일치 크기는 재사용하지 않음 |
| 백그라운드 중단 | iOS 새 파일 보호 속성 통일, 시스템 중단 시 마지막 단계 안내. 백그라운드 실패 원인은 아직 미확정 | Android/PC에 iOS BGTask API를 이식하지 않기. 플랫폼별 수명·취소 정책으로 구현 |

Android Kotlin 경로 기준: `android/app/src/main/java/app/bandmixer/mk2/`.

## 단순 작업 표시 규칙

공유 웹의 `onJobProgress`에 적용했다. PC는 `pc/src/main.ts`의 `renderJob`이 별도 구현이므로 같은 규칙을 이식한다.

| stage | 표시 |
|---|---|
| starting | 작업 준비 중 |
| importing | 음원 준비 중 |
| youtube | 유튜브 음원 확인 중 |
| downloading | 유튜브 음원 다운로드 중 |
| decoding | 음원 처리 중 |
| loading | 음원 분리 준비 중 |
| separating, inferencing | 음원 분리 중 |
| writing | 음원 저장 중 |
| converting | 음원 변환 중 |
| complete | 작업 완료 |
| error, failed | 작업 실패 |
| cancelled | 작업 취소 |
| 알 수 없는 진행 단계 | 음원 처리 중 |

- 진행 중 모델명, CPU/추론 구현, Hz, 호스트, 내부 식별자 등 원시 detail은 화면에 출력하지 않는다. 진행률 막대·취소는 유지한다.
- 전경 처리가 필요한 경우에는 `화면을 유지해 주세요.` 안내만 추가한다.
- 완료 상세는 `작업이 완료되었습니다.`로 통일한다. 내부 성능 기록은 삭제하지 않는다.
- iOS `SeparationJobs.swift`, `YouTubeDownload.swift`의 진행 detail도 단순화했으므로 시스템 백그라운드 작업 UI에도 기술 정보가 나오지 않는다.
- 실패 원인과 재시도/다운로드 보존 안내는 오류로 표시한다. 진단에 필요한 원인을 임의로 성공/일반 처리 문구로 바꾸지 않는다.

## 오류 표시 10초 정책

현재 공유 화면에는 별도 하단 `#message` 요소가 없다. 실제 오류 표시 경로인 작업 패널과 재생 제목 아래 subtitle을 처리했다.

1. 비활성 작업의 error/failed/cancelled 메시지는 최초 표시 후 10,000ms에 패널을 숨긴다. 이때 작업 데이터/파일을 삭제하거나 작업을 재시작하지 않는다.
2. 같은 stage/detail이 다시 전달되어도 타이머를 연장하거나 사라진 메시지를 재표시하지 않는다.
3. 새 오류 내용은 새 10초 표시를 시작한다. 새 진행 작업이나 다른 상태로 전환되면 이전 오류 타이머를 취소해 새 작업 패널을 숨기지 않도록 한다.
4. 재생 오류는 곡 ID와 오류 내용으로 중복을 구분한다. 반복 폴링에도 10초 후 subtitle은 일반 곡 정보로 돌아간다. 오류 해소/내용 변경/곡 변경 때 기존 타이머를 정리한다.
5. 진행 중 작업 패널은 오류 표시 만료 대상으로 삼지 않는다. 취소 버튼·진행률이 사라지면 안 된다.
6. PC는 `renderJob` 외 별도의 오류 출력 요소가 있다면 같은 표시 정책을 그 소유자에 적용한다. 백엔드 오류 상태 자체를 시간 만료로 성공 처리하지 않는다.

## 빌드 연결과 이식 순서

- iOS 레이아웃의 단일 원본은 `ios/Resources/Layout.css`다. `ios/scripts/prepare.py`가 `ios/build/resources/web/ios-layout.css`로 복사하고 공유 CSS 다음에 연결한다. `ios/preview/preview.js`도 같은 원본을 읽는다.
- Android 공유 JS/CSS 변경을 다시 복사할 필요는 없다. iOS 전용 CSS 규칙은 필요한 화면만 Android 소유 CSS에 선택 적용한다.
- PC는 별도 프런트엔드다. `main.ts`의 작업/목록 렌더와 CSS부터 적용하고, 재생 엔진·캐시 변경은 각 소유 구현을 조사한 뒤 적용한다.
- 기존 라이브러리·완료 곡·FLAC 저장 계약을 유지하며 캐시/미완료 작업 정리로 완료 곡이 삭제되지 않도록 한다.

## 검증과 남은 작업

이번 표시 수정에서 직접 실행:

- `node android/tools/test-web.cjs`: 단순 단계 표시·원시 detail 차단·전경 안내 유지·10,000ms 타이머·동일 오류 중복·만료 후 재표시 방지·새 작업의 이전 타이머 취소·재생 오류 만료 및 기존 회귀 검사 통과.
- `node ios/scripts/test_bridge.cjs`: 브리지 회귀 검사 통과.
- `node --check ios/preview/preview.js`, `node --check ios/preview/mock.js`: 문법 검사 통과.
- `.venv/Scripts/python.exe ios/scripts/prepare.py`: 리소스 준비/모델 해시 검사 통과. Xcode 컴파일 결과는 아니다.
- 브라우저 프리뷰의 작업 선택 메뉴에서 기술 문자열을 넣어도 `음원 분리 중`만 표시되는 것을 확인. 오류가 처음 표시되고 10초 경과 후 패널이 숨겨지는 것도 확인했다.

앞선 재생/다운로드 검증 내역과 제한은 `ios/ISSUES-2026-10-19.md`에 있다. Windows 네이티브/DSP 검사 결과를 실제 iOS 소리·백그라운드 성공 증거로 확대하지 않는다.

남은 수동 검사: 새 IPA로 iPhone/iPad의 실제 재생 위치·전체/A-B 반복·좁은 화면/회전·제목 스크롤·오류 만료 확인, 백그라운드 실패 후 동일 링크 캐시 재사용 확인. Android APK·PC 빌드/실행은 이번 요청에서 하지 않았다. GitHub Actions·커밋·push·새 IPA 생성도 하지 않았다.

## 후속: 라이브러리 두 번 탭 경로 수정

- 공유 `app.css`의 `.track:hover`와 행 hover 시 삭제 버튼 노출 효과는 마우스/정밀 포인터 전용 미디어 쿼리로 제한한다. 삭제 버튼은 선택한 곡만 40%로 표시하고, 비선택 곡은 hidden 처리한다. 비선택 곡은 보이지도 클릭/키보드 접근되지도 않아야 한다. iOS의 hover 콘텐츠 노출이 첫 탭을 소모하는 경로를 피하기 위한 변경이다.
- Android 공유 웹에도 적용된다. PC에 옮길 때는 마우스 hover/키보드 focus-visible을 유지한다. pointerdown에서 곡을 선택하는 방식은 스크롤 중 오선택을 만들 수 있으므로 추가하지 않았다.
- 자동 클릭 명령 검사·브라우저 한 번 클릭 선택은 확인했으며, iOS 실제 터치 확인은 별도다.

## 후속: iPad 복귀 후 가로 너비 복구

- iOS 전용 `WebController.swift`/`AppDelegate.swift`/`Resources/Bridge.js`에서 네이티브 앱 영역과 웹 viewport가 불일치할 때 복구하는 경로를 추가했다. 정상 화면은 변경하지 않고, 복귀/크기 변경에 반응하며 페이지를 다시 로드하지 않는다. 현재 앱 영역 너비를 사용하므로 분할 화면도 고려한다.
- `Resources/Layout.css`의 루트 크기는 부모 100%로 통일했다. 가로 breakpoint에서 라이브러리 너비와 음수 마진이 서로 다른 속도로 변하는 전환은 제거했다. 프리뷰의 회전 직후 x=-9px 현상은 x=0으로 바뀌었다.
- 이 WKWebView/UIScene 코드는 Android·PC에 그대로 이식하지 않는다. 해당 플랫폼에 같은 너비 불일치가 재현될 때 각 창/웹뷰 크기 변경 경로를 먼저 확인한다. 현재 수정에서는 Android·PC 소스를 변경하지 않았다.
- 브리지 모형 검사와 CSS 프리뷰는 통과했다. iPad 실제 복귀와 Swift 컴파일/설치 빌드는 아직 미실행이다. 이 소스 변경이 기존 0.1.4 IPA에 포함되었다고 안내하지 않는다.

## 0.1.5 전달 상태

- 가로 복귀 수정은 0.1.5 (6)에서 Swift 기기용 Archive·IPA 검사까지 완료했다. iPad 복귀는 실기기 미검증이다. 최신 빌드 기록/변경 이력은 PATCH_NOTES.md를 원본으로 삼는다. 기존 0.1.4에는 가로 복귀 보정이 없다. Android·PC 소스와 잠금 화면 미디어 컨트롤은 이번 빌드에서 변경하지 않았다.

## 유튜브 순차 처리 대기열 (0.1.6)

- iOS `YouTubeSeparationQueue.swift`는 대기 링크와 상태만 소유한다. `SeparationJobs`는 단일 실제 worker로 다운로드/분리/저장까지 수행한 뒤 다음 항목을 시작한다. 실패는 기록 후 진행하고 취소/시스템 만료는 남은 링크를 멈춘다. 대기 항목 제거와 전경에서 재시작을 지원한다.
- `JobStatus.queue`는 항목/중단 여부/추가 가능 여부를 전달한다. iOS Bridge의 supportsYoutubeQueue=true일 때만 공유 웹에서 여러 줄 입력과 대기열 제어를 활성화한다. Android/PC 백엔드에는 큐를 추가하지 않았다. Android 기존 브리지는 처리 중 추가를 계속 막고 큐 UI는 숨긴다.
- iOS 26의 하나의 연속 작업을 배치 전체에 사용하고 모든 곡 처리/중단 때 종료한다. 다음 곡은 이전 곡의 실제 operation 종료와 성공 시 라이브러리 등록 뒤 시작한다. 완료 다운로드 캐시와 기존 완료 곡 보호를 유지한다.
- 대기열은 메모리 전용이며 강제 종료 후 자동 복원을 제공하지 않는다. 로컬 파일 대기열과 잠금 화면 재생 컨트롤은 별도다.

## 0.1.8 재시도·오류·완료 표시 변경

공유 웹은 완료 task를 숨기고, 긴 오류를 80자 이내의 짧은 안내/두 줄로 제한한다. queue 지원 브리지는 완료 항목을 숨기고 실패/중단 항목에 `retryQueuedYouTube(id)`와 `removeQueuedYouTube(id)`(닫기)를 제공한다. 큐 항목 ID/링크를 유지하고 재시도는 terminal 항목만 waiting으로 바꿔 중복 실행을 막는다. 완료 후 큐/작업 창 숨김, 실패만 재시도 카드, 높이가 부족한 라이브러리 스크롤을 확인한다.

iOS의 OS background download/파일 보호/AppDelegate 이벤트 연결은 플랫폼 전용이다. Android/PC에 그대로 복사하지 말고 각 플랫폼 전송 수명/재시도 저장소로 연결해야 한다. Android는 queue capability가 없어 기존 단일 작업 동작을 유지하며 공유 웹의 오류 축약/완료 창 숨김만 함께 반영된다. PC 코드는 이번에 변경하지 않았다.
