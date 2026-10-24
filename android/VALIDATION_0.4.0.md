# Android 0.4.0-android (13) 검증 기록

- 기록일: 2026-10-24 (한국 시간)
- 현재 작업 트리의 Android 변경으로 빌드. 커밋·푸시 없음. PC의 다른 작업 변경은 제외.
- 사용자 요청에 따라 추가 검증을 중단하고 APK 전달로 마무리함.

## 전달 파일

- APK: `F:/workspace/BandMixer_Mk2/android/BandMixer_Mk2_Mobile_0.4.0_13_SCNet-debug.apk`
- 크기: 97,732,452 bytes
- SHA-256: `29fbdaab81eec1e1730218768abb2c042538bd5b356b1e8b2442f99229291263`
- 패키지: `app.bandmixer.mk2`, versionName `0.4.0-android`, versionCode `13`
- minSdk 26, target/compileSdk 34, ABI `arm64-v8a`, `x86_64`
- Debug APK v2 서명 검증 성공. 인증서 SHA-256 `a9f1d110a73fad14119face6777344c45c70412a7956e6fcacf67059b15c4de4`.
- 보존한 `BandMixer_Mk2_Mobile_0.3.9.1_SCNet.apk`와 같은 인증서. 실제 기기에 다른 서명 앱이 설치되어 있다면 삭제로 우회하지 않는다.

## 직접 실행한 검사

- `node android/tools/test-web.cjs`: 통과.
- `node android/tools/test-presentation.cjs`: 통과.
- `node ios/scripts/test_bridge.cjs`, `node ios/scripts/test_presentation.cjs`: 통과. iOS 네이티브 빌드는 실행하지 않음.
- 기존 Gradle 8.4/JDK 18.0.2.1로 저장소 루트에서 `.tools/gradle-8.4/bin/gradle.bat -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest --offline --console=plain`: 마지막 실행 `BUILD SUCCESSFUL in 19s`.
- JVM 총 37개 중 36개 통과, 유튜브 실네트워크 1개 명시적 생략, 실패/오류 0. 순차 대기열·복구·중복 제외·저장 실패 롤백, 완료 다운로드 재사용·검증된 부분 다운로드의 호출 간 이어받기, PCM 체크포인트 검증·중첩 복원·손상·소유권 테스트 포함.
- lintDebug 통과. 기존 의존성 업데이트·아이콘·배경 관련 경고는 남아 있으며 의존성/아이콘을 임의 변경하지 않음.
- `apksigner.jar verify --verbose --print-certs`: v2 서명 통과. `aapt2 dump badging`: 위 버전·SDK·ABI 확인.
- `git diff --check -- android`: 통과.
- 테스트 브리지를 사용한 웹 프리뷰에서 320×740·800×1280·1280×800의 가로 넘침 없음, 세로 1열/넓은 가로 2열, 곡 선택 후 라이브러리 유지, 복수 링크 입력 확인. 실제 Android WebView 입력 검증은 아님.
- 프리뷰 스크린샷: `app/build/ui-preview/phone-320.png`, `tablet-portrait.png`, `tablet-landscape.png`. 임시 서버 종료.

## 실행하지 않은 검증

- ADB는 정상 시작했으나 연결 기기 없음. 에뮬레이터/시스템 이미지도 준비되어 있지 않아 `connectedDebugAndroidTest`를 실행하지 않음.
- 새 AAC 프레임 경계/임펄스 정렬, 실제 SCNet의 연속 처리와 중단 후 이어하기 일치 계측 검사는 컴파일해 계측 APK로 만들었으며 실행하지 않음.
- 실제 기기의 설치·기존 라이브러리 보존·청취·AAC 음질/파트 동기화·잠금 재생·전화/USB 출력·메모리/발열·취소 공간 회수·강제 종료 후 재시도는 미검증. 사용자가 직접 확인하기로 함.
- 유튜브 실네트워크 다운로드, release 서명/AAB/스토어 업로드, iOS 네이티브/PC 빌드는 미실행.

## 최소 사용자 확인

기존 앱을 삭제하지 않고 전달 APK로 업데이트한다. 기존 곡 하나 재생, 짧은 음원 하나 AAC 분리·4파트 청취, 잠금 재생, 대기열 취소/재시도만 먼저 확인한다. 오류가 있으면 해당 동작과 화면 오류를 전달한다.
