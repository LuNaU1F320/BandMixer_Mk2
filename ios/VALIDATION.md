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

워크플로 업로드 후 직접 실행 결과를 이어서 기록합니다. 아직 iOS 컴파일 성공으로 주장하지 않습니다.

자동 검사 대상: iOS 18 iPhone·iOS 26 iPad 시뮬레이터의 실제 모델/FLAC/Android 기준 PCM·라이브러리 원자적 기록 및 복구·경로 경계·URL/설정 검사. 유튜브 네트워크 검사는 `youtube_smoke=true`로 수동 선택합니다.

## 미검증

- Swift/Apple 프레임워크 컴파일, 실제 iOS 18/26 시뮬레이터 실행.
- YouTubeKit의 현재 서버에 대한 로컬 추출·다운로드 및 실제 iOS 오디오 디코딩.
- Apple 배포 서명·App Store Connect 처리·TestFlight 설치와 업데이트.
- XS·iOS 18의 전경 중단, Air 3·iPadOS 26.7의 백그라운드 실행·거절·만료·사용자 취소·잠금 중 저장.
- 두 기기의 청취·배속·A/B/전체 반복·전화/출력 변경·장시간 분리 메모리·발열·응답성.

실기기 확인 절차와 Apple 설정은 [README.md](README.md)에 있습니다. 빌드/호스트 수치 검사를 실기기 청취·백그라운드 정책의 증거로 사용하지 않습니다.
