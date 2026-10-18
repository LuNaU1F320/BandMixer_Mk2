# Android 0.3.9 — 손잡이 볼륨 조절과 A/B 구간 반복

## 변경된 동작

### 파트 볼륨

- 기존 투명 range 입력은 레일 전체를 덮어 터치한 위치로 값이 바뀌었습니다. 이제 range는 키보드·접근성 입력으로 유지하고 포인터 입력은 별도의 보이는 손잡이에서만 시작합니다. 0/50/100% 프리셋과 뮤트는 유지합니다.
- 손잡이 누르기만으로 값이 바뀌지 않습니다. 가로 이동 6px 이상이고 세로 이동보다 클 때 드래그로 판단하며, CSS touch-action: pan-y로 세로 스크롤을 허용합니다. pointercancel/lostpointercapture 시 드래그를 종료합니다.
- 입력 범위를 0~1로 수정하고 24px 손잡이의 중심 좌표를 12 + gain * (railWidth - 24)로 통일했습니다. 게이지 끝과 손잡이는 같은 좌표를 사용합니다.
- 기존 100% 초과 설정은 UI와 재생 시 100%로 제한합니다. 이후 설정 저장도 최대 100%로 정규화합니다. 라이브러리 삭제나 별도 일괄 마이그레이션은 없습니다. 재생 속도 0.5~1.5배 범위는 유지합니다.

### A/B 구간 반복

- PC src/main.ts의 A/B 설정, 유효 구간 완성 시 자동 활성화, 반대쪽 점을 넘어선 설정의 무효화, 반복 스위치, 초기화, 마커 이동·탐색 동작을 참고했습니다. PC 파일은 수정하지 않았습니다.
- Android에는 버튼 마크업만 있고 이벤트·실행 연결이 없었으므로 웹 UI → AndroidBridge.setLoopRange → MultiTrackPlayer 경로를 구현했습니다.
- 네이티브 믹서는 네 파트의 공통 프레임 위치와 B 미만의 블록 길이를 사용합니다. B에 도달하면 A부터 다음 블록을 공급합니다. 전체 곡 반복보다 구간 반복을 우선하며, 구간이 꺼지면 전체 반복 설정을 따릅니다.
- WebView 상태 통지/타이머로 B 도달을 판정하지 않습니다. 재생 버퍼에 대기 중인 소리로 인한 조작 반영 지연과 실제 경계의 청취 품질은 기기에서 확인해야 합니다.
- A/B 설정은 재생 준비 후 사용할 수 있습니다. 마커를 드래그해 변경하거나 눌러 해당 위치를 탐색할 수 있습니다. 활성 구간 밖으로 탐색하면 A로 돌아갑니다. 곡 변경·음원 재준비 시 구간을 초기화하고 디스크에 저장하지 않습니다.
- 다운로드·분리·중단 복구 정책은 변경하지 않았습니다.

## 주요 변경 파일

- app/src/main/assets/web/app.js, app.css, index.html
- app/src/main/java/app/bandmixer/mk2/MainActivity.kt
- app/src/main/java/app/bandmixer/mk2/audio/MultiTrackPlayer.kt, PlaybackLoopRange.kt
- app/src/main/java/app/bandmixer/mk2/library/TrackManager.kt
- tools/test-web.cjs, app/src/test/java/app/bandmixer/mk2/PlaybackLoopRangeTest.kt
- app/build.gradle.kts: versionCode 10 / versionName 0.3.9-android.
- README.md

## 직접 검증한 사항

```powershell
node --check android/app/src/main/assets/web/app.js
node android/tools/test-web.cjs
$env:JAVA_HOME='C:/Program Files/Java/jdk-18.0.2.1'
& .tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
& .tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.9.apk
```

- JS 구문 및 DOM 모형 회귀 검사 통과: 손잡이 터치 시 점프 없음, 세로 이동 무시·취소, 0/50/100% 좌표·클램프, 실시간 프리뷰·설정 저장, A/B 설정·무효화·스위치·초기화·마커 이동·탐색·브리지 호출·곡 변경 초기화.
- 단위 테스트 17개 통과. 새 경계 테스트 3개는 B를 넘지 않는 블록 분할, A로 복귀, 1프레임/곡 끝 구간 반복, 잘못된 구간 거부를 검사했습니다. 실제 AudioTrack 청취 검사는 아닙니다.
- 유튜브 실네트워크 테스트 1개는 기본 설정에 따라 생략했습니다. 기존 연결 복구 테스트 6개는 통과했습니다.
- Lint 및 APK/계측 테스트 APK 빌드 BUILD SUCCESSFUL. Lint 경고는 의존성 버전·기존 아이콘·Overdraw 항목이며 오류는 없습니다.
- APK v2 서명, 모델 포함, 웹 자산과 소스 일치, DEX의 네이티브 구간 반복 구현 포함을 확인했습니다.
- APK: BandMixer_Mk2_Mobile_0.3.9.apk, 210,993,278 bytes.
- SHA-256: 6c8eb865cc4cdf4b3646538c9019bfad4ae59707c4a7abcf1f804bf81e4b5e98
- 로그: build-verification-0.3.9.log, apk-signature-0.3.9.log, apk-verification-0.3.9.json. 이전 APK 대비 웹 변경 비교: web-changes-0.3.9.diff.

## 검증하지 못한 사항과 이유

연결 기기가 없어 실제 WebView의 스크롤·손잡이 터치·표시 좌표·접근성 입력, 반복 경계의 소리, 속도 변경·뮤트·탐색을 함께 사용한 실기기 청취는 미실행입니다. 계측 테스트는 빌드만 했습니다.

## 사용자에게 필요한 조치

앱을 삭제하지 말고 0.3.9 APK로 업데이트합니다.

1. 카드 위로 세로 스크롤하거나 레일을 눌러도 볼륨이 바뀌지 않는지 확인합니다.
2. 손잡이를 드래그해 0/50/100% 위치와 소리를 확인합니다. 끝까지 움직여도 100%를 넘지 않아야 합니다.
3. 곡 준비 후 시작 위치에서 A 설정, 끝 위치에서 B 설정을 누르면 구간 반복이 켜집니다. B에서 A로 돌아오는지 확인합니다.
4. 마커 드래그, 반복 끄기/켜기, 초기화, 곡 변경, 속도 변경과 파트별 뮤트를 함께 확인합니다.
