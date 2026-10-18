# iOS 구현 검증 기록 — 2026-10-19

## Windows에서 직접 실행한 검사

- `python ios/scripts/prepare.py`: SCNet 52,271,228 bytes 및 SHA-256 `a95d3f72d4744ec09144372ac916171adb27120665e0228ef3f3b85daf87e706` 일치. Android 원본을 수정하지 않고 `ios/build`에 리소스 준비.
- `node ios/scripts/test_bridge.cjs`: iOS 동기 초기 캐시·명령 전달·콜백 허용 목록 검사 통과.
- `node android/tools/test-web.cjs`: 기존 Android 웹 화면 회귀 검사 통과.
- MSVC C++17 `/O2 /fp:precise`로 `Tests/native_tests.cpp`와 `Native/PlaybackRing.cpp`를 컴파일하고 실행. 링 버퍼 순환·공통 커서·이미 큐에 있는 음원의 볼륨 즉시 반영·A/B 순환 위치·언더런 무음·중첩 합성·모델 행 매핑·무음 후 이전 결과 미사용 검사 통과.
- `python ios/scripts/verify_dsp.py ios/build/native-tests/results`: Android 공식 Torch 기준 스펙트럼 288개 지점 검사 통과. 네 파트 역변환 최대 오차 `7.450580596923828e-08` (기존 허용치 `2e-5` 미만).
- 공식 Windows CPU ONNX Runtime 1.17.1과 FLAC 1.5.0을 사용해 같은 `Native/SeparationEngine.cpp`를 컴파일하고 `Tests/engine_tests.cpp` 실행. 실제 SCNet 추론, 네 FLAC의 원 PCM 바이트 왕복 일치, 입력/출력 프레임 수, 취소, 파일 저장 실패 검사 통과.
- 44.1kHz 스테레오 1초 Android 기준 WAV로 검사. 각 파트는 44,100프레임이며 Android 기준 PCM과 최대 차이는 보컬·드럼·베이스·나머지 모두 1. 네 파트 파일은 서로 다름.
- 해당 호스트 단일 실행의 네이티브 분리 전체 약 1.80초, 추론 약 1.23초. 짧은 합성 기준 입력의 Windows 측정이며 iPhone/iPad의 처리 시간·품질·성능 증거가 아님.
- Git Bash `bash -n`으로 빌드·시뮬레이터·TestFlight 스크립트 문법 검사 통과. PyYAML로 워크플로·XcodeGen YAML, plistlib으로 개인정보 plist 구문 확인.

Windows 샌드박스에서는 Git Bash의 프로세스 시작과 CMake/MSVC 디버그 정보 도구가 제한되어 해당 검사·FLAC 호스트 빌드는 승인된 제한 밖 실행으로 완료했습니다. 다운로드 라이브러리·생성 결과는 `ios/build` 아래이며 Git에 포함하지 않습니다.

## macOS Actions 검사

- 실행 [39154943637](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39154943637): iOS 18 시뮬레이터용 앱과 XCTest 컴파일·링크 성공. 테스트 6개 중 라이브러리 기록/복구, 설정 검증, URL 경계 검사 3개 통과. 웹 초기 로딩, 모델 검사, 유튜브 로컬 추출 3개 실패로 종료 코드 65. iOS 26 검사와 Archive 단계는 실행되지 않음.
- 초기 반복 실패는 실행 파일명·시뮬레이터 아키텍처·Swift continuation 타입·Debug 테스트 접근·테스트 호스트 링크 설정 오류였다. 위 실행에서는 이 단계를 통과했으나 기능 테스트는 아직 실패했다.
- 웹 테스트가 초기 빈 문서의 `document.readyState`만 확인하던 조건을 실제 앱 URL·브리지 주입 완료 조건으로 수정. 모델 파일은 크기 확인 후 지정 바이트 범위만 읽고, 테스트 실패 메시지에 모델 검증/WAV 디코딩/추론 단계를 추가했다.
- 실행 [39174680983](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39174680983): 모델 검증과 웹 페이지/브리지 로딩 통과. 웹 명령의 `undefined` 반환값을 Swift 비동기 API가 받지 못해 `WKErrorDomain Code=5`, WAV 디코딩에서 `Foundation._GenericObjCError.nilError` 발생. 3개 통과·2개 실패·유튜브 1개 명시적 생략. JavaScript 테스트 명령에 `true` 반환을 추가하고 WAV 읽기 요청을 남은 프레임 수로 제한했다. 테스트 스크립트는 iOS 18 실패 시에도 iOS 26 검사를 수행한 뒤 어느 한쪽 실패를 전체 실패로 보고하도록 변경했다.
- 유튜브 실패 로그: 양쪽 로컬 클라이언트 응답의 `videoDetails.videoId`가 없어 YouTubeKit이 응답을 제외하고 `extractError`로 실패. 고정 리비전은 확인 당시 공식 main의 최신 커밋이다. 서버 응답의 거절 이유는 아직 확인하지 못했으므로 데이터센터 IP 차단이나 기기에서도 실패한다고 단정하지 않는다. 외부 추출 서버로 전환하지 않는다.
- 최종 실행 [39175192680](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39175192680), 커밋 `f63cc95`: **성공** (6분 21초). macOS 15 ARM64·Xcode 26.2. iOS 18 iPhone 16 Pro 및 iOS 26 iPad Pro 13-inch (M5) 시뮬레이터에서 각 5개 통과·0개 실패·유튜브 네트워크 1개 명시적 생략. 실제 XS·Air 3 실행 결과가 아니다.
- 양쪽 OS에서 웹 화면/네이티브 명령 왕복, 실제 SCNet 추론, 네 파트 FLAC와 PCM 왕복 일치, Android 기준과 샘플 차이 3 이내, 길이 보존, 라이브러리 원자적 저장/복구/실패, 설정 및 URL 경계 검사 통과. WAV 읽기 요청을 남은 프레임 수로 제한한 뒤 통합 검사 성공. 모델 해시 문제로 확인된 것은 아니다.
- 같은 실행에서 `xcodebuild ... -configuration Release -destination generic/platform=iOS CODE_SIGNING_ALLOWED=NO archive`의 `ARCHIVE SUCCEEDED` 확인. `ios-build-8-1` artifact에 두 `.xcresult` 및 `BandMixer-unsigned.xcarchive` 보존 (3일 보존 정책). 서명된 IPA/TestFlight 업로드는 실행하지 않았다.
- 성공 artifact를 Windows로 내려받아 Archive의 arm64 Mach-O, 최소 OS 18.0, iPhone/iPad family `[1,2]`, `iPhoneOS` 플랫폼, audio/processing 모드 및 백그라운드 식별자를 확인했다. 번들 안 모델 SHA-256과 웹/브리지 파일 포함 검사 통과.
- 두 `.xcresult`에 저장된 원본 PNG를 추출해 세로 화면을 직접 확인했다. iPhone의 세로 4파트 배치와 iPad의 2열 배치 및 한글 표시는 확인했다. 회전·스크롤·입력·청취·실기기 UI 검증을 대신하지 않는다. 로컬 캡처: `ios/build/actions-success/iOS-18-screen.png`, `iOS-26-screen.png` (Git 제외).

자동 검사 대상: iOS 18 iPhone·iOS 26 iPad 시뮬레이터의 실제 모델/FLAC/Android 기준 PCM·라이브러리 원자적 기록 및 복구·경로 경계·URL/설정 검사. 유튜브 네트워크 검사는 `youtube_smoke=true`로 수동 선택합니다.

## 미검증

- YouTubeKit의 현재 서버에 대한 로컬 추출·다운로드 성공 및 다운로드한 M4A의 iOS 디코딩.
- Apple 배포 서명·App Store Connect 처리·TestFlight 설치와 업데이트.
- XS·iOS 18의 전경 중단, Air 3·iPadOS 26.7의 백그라운드 실행·거절·만료·사용자 취소·잠금 중 저장.
- 두 기기의 청취·배속·A/B/전체 반복·전화/출력 변경·장시간 분리 메모리·발열·응답성.

실기기 확인 절차와 Apple 설정은 [README.md](README.md)에 있습니다. 빌드/호스트 수치 검사를 실기기 청취·백그라운드 정책의 증거로 사용하지 않습니다.
