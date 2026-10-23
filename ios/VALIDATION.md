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

## 사용자 실기기 보고 — 2026-10-19

- 사용자 보고 원문: "테스트는 되었음". 무료 서명용 IPA 제공 및 설치 안내 뒤 받은 확인이다. 기기 종류와 세부 검사 항목은 명시되지 않았으므로 두 기기의 전체 기능·백그라운드 동작 완료로 확대 기록하지 않는다.
- 유튜브 비교 요청에 대한 사용자 보고 원문: "아 진즉에 되고있었네 이전 버전도". 기존 설치 버전의 기기 내 유튜브 처리가 동작한다는 사용자 확인으로 기록한다. 자동 실행·두 기기·모든 URL 형태·백그라운드 처리까지 직접 검증한 것으로 확대하지 않는다.
- 기존 아이콘 대신 임시 막대 아이콘이 사용된 누락을 확인했다. Android/PC 공통 원본 아이콘을 iOS 빌드 입력으로 연결하고 macOS AppKit에서 흰 배경의 불투명 PNG로 내보내도록 수정했다. 원본 그림 파일은 변경하지 않는다.

## 유튜브 후속 검사 — 2026-10-19

- Windows에서 yt-dlp 2026.08.19로 공개 영상 `jNQXAC9IVRw`의 M4A(itag 140) 추출 성공. iOS YouTubeKit 성공의 증거로 사용하지 않는다.
- 같은 VISIONOS 공개 플레이어 요청을 비교했다. 방문자 식별자 헤더가 있으면 `OK` 및 음원 형식 목록을 받았고, 헤더를 제거하면 `LOGIN_REQUIRED / Sign in to confirm you're not a bot`를 받았다. iOS와 같은 watch 페이지의 첫 설정 블록에서 식별자를 얻어 보낸 PC 요청도 성공했다. GitHub 서버의 실제 거절 이유는 별도 검사한다.
- 선택형 iOS 네트워크 검사를 다운로드/디코딩에서 실제 `SeparationWorker`를 통한 SCNet 분리·네 FLAC 검증·라이브러리 등록까지 확대했다. PC 요청 진단은 식별자 존재 여부와 서버 상태/이유만 출력하고 쿠키·식별자 원문·음원 URL은 출력하지 않는다.
- 실행 [39184763369](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39184763369): 아이콘 내보내기 및 앱/테스트 컴파일 성공. GitHub 서버의 독립 요청은 `visitorPresent=true`인데도 `LOGIN_REQUIRED / Sign in to confirm you're not a bot`, 음원 형식 0개를 반환했다. iOS 18의 기본 5개 검사는 통과했지만 실제 유튜브 검사는 추출 단계에서 약 6.4초 만에 실패했다. 분리/FLAC 저장 단계에는 도달하지 않았다.
- 위 실행은 테스트 종료 로그 이후 정리 구간에서 대기가 지속되어 직접 취소했다. iOS 26/Archive 성공으로 기록하지 않는다. 이후 검사에는 단계별 로그, XCTest 180초 기본/240초 최대 제한, 시뮬레이터 종료 30초 제한을 추가했다. 동일 원인인지 확인되지 않은 앱 실행 중 무한 대기로 단정하지 않는다.
- 앱은 계속 YouTubeKit의 로컬 추출만 사용한다. 외부 추출 서버·프록시·로그인 쿠키를 추가하지 않았다. GitHub의 거절 결과와 PC 성공을 실기기 성공으로 바꾸어 기록하지 않는다. 이후 사용자에게서 기존 버전의 유튜브 처리 동작 확인을 받았으므로 추출기 대체 패치를 추가하지 않았다.
- 대체 로컬 클라이언트 응답 비교 실행 [39186131970](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39186131970)은 취소 요청 전에 실패로 종료됐다. VISIONOS·ANDROID_VR 요청은 봇 확인으로 거절됐고, 두 임베디드 요청도 사용 불가 응답을 받았다. iOS 18/26 각각 기본 5개 검사는 통과했지만 유튜브 추출 검사 1개는 실패했다. 두 시뮬레이터 종료까지 진행했으며 Archive 단계에는 도달하지 않았다. GitHub의 접근 제한과 실제 기기의 사용자 확인을 별도로 유지한다.

## 아이콘 적용 빌드 0.1.1 (2)

- 실행 [39185740468](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39185740468), 소스 `fad262c`: 성공 (7분 12초). iOS 18/26 각각 기본 검사 5개 통과, 유튜브 네트워크 1개 생략, 서명 없는 기기용 Archive 성공.
- Archive의 iPhone/iPad `CFBundleIcons`가 `AppIcon`을 가리키는지 확인했다. 실제 152px iPad 아이콘을 iOS 최적화 PNG에서 디코딩해 직접 확인했으며, 기존 공통 아이콘 그림과 방향이 맞고 알파가 모두 255인 것을 확인했다. 기기 홈 화면 확인은 사용자 검사로 남긴다.
- `scripts/package-unsigned.py`를 실행해 `ios/build/free-device-test/BandMixer-0.1.1-test-unsigned.ipa` 생성. 51,269,284 bytes, SHA-256 `abf102367b87719e0aee02a49709280f76960c7352226aee8aba427279579e07`. ZIP CRC·포함 모델 해시·실행 권한 검사 통과. 기존 0.1.0 IPA는 보존했다.

## 커버 저장·사진 변경 0.1.2 (3)

- 새 유튜브 작업은 YouTubeKit 메타데이터의 썸네일을 HTTPS로 가져와 긴 변 1024px 이하의 불투명 JPEG로 저장한다. 5MiB 수신 상한과 요청/전체 시간 제한을 적용했다. 이미지 거절·손상·저장 실패 시 커버 없이 음원 분리를 계속하고, 작업 취소는 그대로 전파한다. 음원 추출 방식과 FLAC 저장 형식은 유지한다.
- 재생 화면의 커버 버튼에 iOS 브리지 명령과 `PHPickerViewController`를 연결했다. 사진을 읽고 축소한 뒤 앱 라이브러리에 복사한다. 선택을 시작한 곡 ID를 유지하며 취소·읽기 실패 때 기존 커버는 변경하지 않는다. 새 파일 저장 및 JSON 원자적 기록이 성공한 뒤 이전 커버를 정리한다. 매번 새 파일명을 사용해 WebView의 이미지 캐시를 피한다.
- iOS 에셋 준비 시 목록 썸네일의 Android 전용 주소를 `bandmixer://app/library/`로 변환한다. Android·PC 소스는 변경하지 않았다. 기존 곡에 유튜브 썸네일을 자동 소급하지 않는다.
- Windows 실행: `node ios/scripts/test_bridge.cjs`, `node android/tools/test-web.cjs`, `.venv/Scripts/python.exe ios/scripts/prepare.py`, `node --check ios/build/resources/web/app.js`, `git diff --check` 통과.
- 자동 검사 추가: 이미지 형식/축소/손상 입력, 커버 교체·재시작 후 보존·JSON 저장 실패 시 복구, 실제 네 FLAC 등록 시 커버 보존, 웹 목록의 iOS 이미지 주소 및 커버 명령 연결.
- 실행 [39187953732](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39187953732): 앱/테스트 컴파일과 iOS 18/26의 커버 교체·저장 복구·화면·실제 FLAC 등록 검사는 통과했다. 이미지 축소 검사의 불투명 픽셀 형식을 `.none`으로만 제한한 잘못된 조건 때문에 각 OS에서 1개 실패했다. 반환된 `.noneSkipLast`도 알파가 없는 형식이므로, 검사에서 세 가지 불투명 형식을 허용하도록 수정했다. 해당 실행은 Archive 성공으로 기록하지 않는다.
- 후속 실행 [39188697964](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39188697964)은 사용자의 GitHub Actions 중단 요청에 따라 취소했다. 이후 `completed / cancelled`와 Archive 생략을 확인했다. 이 실행에서 0.1.2 IPA를 생성했다고 기록하지 않는다. 사용자는 설치 파일 제공을 위해 유튜브 네트워크 검사를 끈 빌드 한 번을 별도로 승인했다. 추가 반복 실행은 하지 않는다.
- 승인 후 실행 [39189003727](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39189003727): iOS 18에서 7개 통과·유튜브 1개 생략·실패 0개, `TEST SUCCEEDED`까지 확인했다. `Completed iOS 18 tests; shutting down simulator` 이후 약 20분간 다음 로그가 없어 취소했다. 따라서 커버 검사 수정의 iOS 18 통과는 확인했지만 iOS 26 재검사와 Archive는 완료되지 않았다. 사용자가 push한 `97122c8`에서 `build_only` 입력을 추가했다. 기본 검사 경로는 유지하고 `build_only=true`일 때만 시뮬레이터 검사를 생략한다. 사용자의 push 확인 후 해당 옵션으로 설치용 빌드를 진행했다.
- 설치 전용 실행 [39190958707](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39190958707), 소스 `97122c8`: 성공 (3분 2초). `build_only=true`, `upload_testflight=false`, `youtube_smoke=false`. 브리지·공유 화면·네이티브 DSP 검사를 통과하고 `ARCHIVE SUCCEEDED`를 확인했다. 이 실행은 iOS 18/26 시뮬레이터 검사와 유튜브 네트워크 검사를 생략했으므로 해당 검사 통과로 기록하지 않는다.
- `scripts/package-unsigned.py`로 `ios/build/free-device-test/BandMixer-0.1.2-test-unsigned.ipa` 생성 및 검사 완료. 버전 0.1.2 (3), 51,280,901 bytes, SHA-256 `1bdbeffcf679636646a6dc2e92d473339b0c2695b1f3e1a8c3e1c55e7f133f62`. ZIP CRC·포함 모델 SHA·실행 권한 검사 통과. 기존 0.1.0/0.1.1 IPA는 보존했다. iLoader에서 같은 계정으로 다시 서명해 덮어 설치할 수 있다.
- 실기기 확인 필요: 새 유튜브 곡의 목록·재생 커버 표시, 커버를 눌러 사진 선택 및 변경, 사진 선택 취소 시 이전 커버 유지, 앱 재실행 후 유지. 사진 보관함/iCloud 사진 선택은 자동 검사로 완료했다고 기록하지 않는다.

## 남은 실기기 검사

- 유튜브 실기기 동작은 사용자 확인을 받았다. 두 기기별 모든 URL 형태 및 백그라운드 처리의 상세 검사는 남아 있다. GitHub 서버의 유튜브 자동 통합 검사는 봇 확인 거절로 통과하지 못했다.
- Apple 배포 서명·App Store Connect 처리·TestFlight 설치와 업데이트.
- XS·iOS 18의 전경 중단, Air 3·iPadOS 26.7의 백그라운드 실행·거절·만료·사용자 취소·잠금 중 저장.
- 두 기기의 청취·배속·A/B/전체 반복·전화/출력 변경·장시간 분리 메모리·발열·응답성.

실기기 확인 절차와 Apple 설정은 [README.md](README.md)에 있습니다. 빌드/호스트 수치 검사를 실기기 청취·백그라운드 정책의 증거로 사용하지 않습니다.

## 0.1.3 (4) 설치 파일 — 2026-10-19

- 실행 [39235144670](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39235144670), 소스 `4c71317`: 성공. build job 2분 39초. `build_only=true`, `upload_testflight=false`, `youtube_smoke=false`.
- 브리지·공유 웹·컴파일한 네이티브 DSP 검사 및 기기용 Archive 성공. 시뮬레이터·유튜브 네트워크 검사·TestFlight 업로드는 생략했다. 이번에 추가한 Swift XCTest는 실행하지 않았다.
- artifact `ios-build-18-1`을 `ios/build/actions-playback-013/`로 다운로드 완료 후 `scripts/package-unsigned.py` 실행.
- IPA: `ios/build/free-device-test/BandMixer-0.1.3-test-unsigned.ipa`, 51,290,873 bytes, SHA-256 `4bfa4d04bb9c8206167aeb720cc2a98386cbb4551bc41700f73eafc20eea91ee`.
- ZIP CRC·모델 SHA·Mach-O 실행 권한 검사 통과. Info.plist의 0.1.3/4·iPhoneOS·최소 iOS 18.0·device family [1,2]·아이콘 확인. 번들의 JS/공유 CSS/iOS 레이아웃이 CRLF 정규화 후 현재 소스와 일치하며 레이아웃 링크가 포함됨을 확인했다.
- 기존 IPA는 보존했다. iLoader에서 기존과 같은 계정으로 재서명/덮어 설치한다. 앱 삭제는 필요하지 않다.
- 재생 바 정지/출력 위치 보정·전체 반복 전환·A/B 핀 간격·세로/가로 배치·제목 스크롤·작업 단계/오류 만료·다운로드 보존을 포함한다. 실제 iPhone/iPad에서 소리와 재생 바가 맞는지, 백그라운드 분리 실패 후 같은 링크 재시도가 다운로드 없이 실행되는지는 미검증이다. 빌드 성공을 해당 동작의 실기기 성공으로 기록하지 않는다.

## 0.1.4 (5) — 선택 곡 삭제 버튼 및 터치 hover 수정

- 사용자 보고: 0.1.3에서 곡 선택에 두 번 탭 필요. 이후 삭제 버튼은 선택 곡에만 노출하도록 사용자가 명시했다.
- 처음 시작한 [39236260721](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39236260721)은 비선택 삭제 버튼도 보이는 안이므로 취소 요청했고 결과물을 배포하지 않았다.
- 최종 실행 [39236449384](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39236449384), 소스 `7603e14`: build job 2분 47초 성공. 설치 전용 옵션으로 웹·브리지·네이티브 DSP 검사 및 Archive 성공, 시뮬레이터/유튜브 네트워크/TestFlight 생략.
- `ios-build-20-1` 다운로드 후 package-unsigned.py로 `ios/build/free-device-test/BandMixer-0.1.4-test-unsigned.ipa` 생성. 51,290,952 bytes, SHA-256 `2df3dd00a952a9ea400bc7d41b8ba8b7d0d57ea0958d76edcd6dc454b7a51e2b`.
- ZIP CRC·모델 해시·실행 권한 검사 통과. 0.1.4/5 및 iPhone/iPad family 확인. 번들 JS/CSS가 현재 소스와 줄바꿈 정규화 후 일치하고, 선택 곡만 삭제 버튼을 노출하는 코드와 hover 미디어 조건이 포함됨을 확인했다.
- 단일 클릭의 selectTrack 명령 1회 전달·선택 곡/비선택 곡의 hidden 상태 자동 검사 통과. 프리뷰에서 한 번 클릭해 다른 곡의 제목/선택/삭제 버튼 표시가 바뀜을 확인했다.
- iOS 손가락 첫 탭 선택·스크롤 중 오선택 없음·삭제 확인 취소·마우스/트랙패드 사용은 실기기 미검증이다. 원인 후보를 실제 iOS 이벤트 추적으로 확정한 것은 아니다.

## 0.1.5 (6) — 가로 복귀 보정 및 패치 노트

- [39248720935](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39248720935), 소스 `c2850c7`: build job 3분 7초 성공. 설치 전용 옵션으로 패치 노트/리소스 준비·브리지·웹·네이티브 DSP·Swift 기기용 Archive 통과. 시뮬레이터·YouTube 네트워크·TestFlight 생략.
- `ios-build-21-1` artifact 다운로드 후 `package-unsigned.py`로 `ios/build/free-device-test/BandMixer-0.1.5-test-unsigned.ipa` 및 `.md` 생성.
- IPA 51,297,647 bytes, SHA-256 `10e239226bece06623f898ccd89238fc1417d8ca788a8ca6b489a4111f477d3a`. CRC·모델 해시·Mach-O 실행 권한, Info.plist 0.1.5/6·iPhoneOS·device family [1,2]·아이콘 확인. 가로 복귀 Bridge.js/Layout.css의 소스 일치와 동봉 노트/번들 노트 일치 확인.
- 기존 IPA 0.1.0~0.1.4도 Info.plist·크기·SHA·CRC 재검사 통과. 기존 Actions 20건 결과 상태를 대조해 PATCH_NOTES.md에 성공 5/실패 10/취소 5건을 기록했고, 이번 성공으로 전체 21건이다. 초기 실패 실행은 상태를 확인한 것이며 모든 원본 로그를 재진단하지 않았다.
- 별도 임시 fixture에서 prepare.py를 실제 실행해 현재 버전 노트 누락/중복을 거절하는지 확인했다. 정상 노트는 리소스 준비 및 Actions에서 통과했다.
- iPad에서 가로 홈/잠금 후 복귀·백그라운드 중 회전·분할 화면·재생/선택 유지·사진/파일 선택창 복귀는 실기기 미검증이다. 기존 0.1.4에 이 보정이 포함됐다고 안내하지 않는다. MediaPlayer 시스템 컨트롤은 구현하지 않았다.

## 0.1.6 (7) — 유튜브 순차 처리 대기열 소스

- 유튜브 여러 줄 입력/처리 중 추가, 단일 worker의 다운로드→분리→FLAC 저장/등록→다음 곡, 대기 항목 제거, 실패 기록 후 진행, 사용자/시스템 중단 시 남은 링크 보관·전경 재시작을 구현했다.
- 네이티브 큐는 메모리 전용이다. 화면 재생성/앱 복귀는 기존 AppModel/SeparationJobs 객체가 소유하며 강제 종료 후 큐 자동 복원은 없다. 기존 완성 곡/다운로드 보존 정책을 유지한다.
- iOS 26은 한 배치에 한 BGContinuedProcessingTask를 유지하고 배치 완료/중단 때만 종료한다. 완료한 곡 수와 현재 곡 진행률로 시스템 진행을 갱신한다. 전경 처리의 실제 백그라운드 진입은 취소·큐 중단이며 일시 비활성화만으로 취소하지 않는다.
- Windows 실행: `node android/tools/test-web.cjs` (큐 기능 opt-in, 추가 버튼, 대기 제거, 실행 항목 보호, 진행 콜백의 DOM 재생성 방지, 중단 후 다시 시작 표시, 기존 Android 단일 작업 유지), `node ios/scripts/test_bridge.cjs`, 프리뷰 JS 문법 검사, prepare.py, git diff --check 통과.
- 브라우저 프리뷰: textarea에 3개 링크 일괄 추가, 가상 작업의 순차 전환, 중단 후 남은 대기 링크, 대기 항목 제거, 다시 시작 확인. 프리뷰는 다운로드·추론·iOS BGTask를 실행하지 않는다.
- `Tests/QueueChecks.swift`를 추가하고 prepare.py의 macOS 경로에서 실제 Swift 큐 모델과 함께 컴파일/실행하도록 연결했다. FIFO/단일 실행/진행 중 추가/실패 후 다음/중단/재시작/제거/늦은 완료 콜백/스냅샷 검사를 포함한다. Windows에서는 실행하지 않았고, 아래 macOS Actions에서 실제 컴파일/실행해 통과했다.
- 이전 커밋·push 시도는 자동 승인 검토에서 명시적 승인 부재로 차단됐다. 이후 사용자가 ‘IPA까지 진행해보자’ 및 ‘커밋·push 후 설치 빌드 실행’으로 승인해 설치 전용 빌드를 진행한다.
- 실기기 남은 검사: 짧은 링크 2~3개 순차 다운로드/분리/등록, 중간 추가·제거, 접근 불가 링크 이후 다음 곡 진행, 사용자/시스템 취소와 복귀/재시작, 실패 후 다운로드 캐시 재사용. 백그라운드에서 전체 큐가 완료되는 것은 보장하지 않는다.

## 0.1.6 (7) 설치 빌드 — 2026-10-20

- 사용자의 명시적 커밋·push·설치 빌드 승인 후 `d0809bb`를 push했다. [39398539311](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39398539311): build job 2분 53초 성공, `ios-build-22-1` 다운로드 완료.
- 로그에서 `PASS Swift YouTube queue FIFO / exclusive worker / append / failure / cancel / resume / remove / stale completion / snapshot`, 웹·브리지 PASS, native ring/gains/cursor/overlap/silence PASS, DSP 288 points 및 inverse delta 7.450580596923828e-08 PASS, `ARCHIVE SUCCEEDED` 확인.
- 설치 전용 옵션으로 시뮬레이터 XCTest·유튜브 네트워크·TestFlight는 실행하지 않았다. 실제 모델 추론을 이번 빌드에서 실행했다고 기록하지 않는다.
- `package-unsigned.py`로 0.1.6/7 IPA 및 동봉 노트 생성. 51,315,397 bytes, SHA-256 `254a2d5faebccb3b20560f2897c5f46fd463870260243b48355d52806ce692b2`. CRC·모델 SHA·Mach-O 실행 권한 검사 통과.
- 별도 Python ZIP/plist 검사로 최소18.0·iPhoneOS·device family [1,2]·아이콘 확인. URL 스킴/스타일 삽입 및 줄바꿈 정규화 후 번들 app.js/app.css/index.html/Bridge.js가 소스와 일치하고 큐 capability/renderer가 포함됐는지 확인. 동봉 `.md`와 번들 노트 바이트 일치 확인.
- 기존 IPA는 보존했다. iLoader에서 기존과 같은 계정으로 재서명/덮어 설치한다. 실기기 큐/다운로드/추론/백그라운드 정책은 위 수동 검사로 남긴다.

## 0.1.7 (8) 안정성 수정 — 2026-10-20

- 제공받은 CPU 보고서는 0.1.6/7, footprint 1707.41 MB 및 `Action taken: none`을 기록했다. Jetsam 보고서의 BandMixer는 frontmost/active, `proc-thrashing`, rpages 109331 × 16384 = 1708.296875 MiB였다. 메모리 부담 근거이며 CPU 제한 강제 종료로 해석하지 않는다. 백그라운드 작업의 개별 실패 원인까지 확정하지 않는다. 개인 진단 원본은 저장소에 추가하지 않았다.
- `python ios/scripts/check_inference_memory.py`: 격리된 Windows 프로세스, 실제 SCNet 모델, pinned ORT 1.17.1 CPU, 각 설정 2회 추론, 재사용 I/O 버퍼. baseline 1,852,743,680 bytes / 1.2448793, 1.309725초, 변경 설정 1,008,816,128 bytes / 2.1626398, 2.1974246초. 출력 최대 차이 0.00017547607421875, atol/rtol 2e-4 비교 통과. 보고서 `ios/build/inference-memory/comparison.json`. Windows RSS와 iOS phys_footprint를 같은 수치로 취급하지 않는다.
- MSVC 14.51 /O2 /MD /utf-8 /fp:strict, ORT 1.17.1, 기존 검증된 FLAC 정적 라이브러리로 수정한 SeparationEngine.cpp와 engine_tests.cpp를 컴파일했다. 첫 로컬 링크 시도는 CRT 설정 불일치로 실패했고 /MD로 수정했다. 모델 경로 오타 시도도 실패 후 model.json의 실제 경로로 재실행했다. 소스/의존성 변경으로 우회하지 않았다.
- `engine-tests-stability.exe <model.json의 모델> android/app/src/test/resources/scnet/input.pcm ios/build/native-tests/stability-inference`: 실제 모델 추론, 4파트 FLAC 왕복, 원본 길이 보존, 취소, 저장 실패 검사 PASS. 네 파트 PCM을 Android 공식 fixture와 비교해 각 최대 차이 1 확인. 새 WAV 파일은 생성하지 않았다.
- 새 XCTest `testSeparationDiagnosticsSurvivesAndBoundsHistory`: 최근 32개 표본 제한, 경고/종료 기록, 이전 파일 보존과 running 표본 유지 검사 추가. Windows에 Swift/UIKit/Xcode가 없어 실행하지 않았다. Apple task_info 경로도 Windows 빌드 대상이 아니므로 iOS에서의 컴파일/값 확인은 남는다.
- 시스템이 메모리 경고를 보내기 전에 종료할 수 있다. 메모리 표본은 5초/단계별 관측 최대이며 실제 순간 최대를 보장하지 않는다. running 상태로 파일이 끝나도 강제 종료/충돌/시스템 종료 중 정확한 원인은 별도 .ips로 판단한다.
- 실기기 남은 검사: 같은 곡 전경 완주 및 phys_footprint 비교, 메모리 경고 시 현재 작업 취소/대기열 중단/다운로드 캐시 유지, 백그라운드 만료 후 Diagnostics 회수, 여러 곡 순차 처리. 새 IPA/실기기 성공으로 기록하지 않는다.

## 0.1.7 후속 — 기기별 분기와 청크 이어하기

- 사용자가 좋은 기기의 속도 유지, 낮은 사양 보호, 설치 용량 증가 제한, 가능하면 중단 후 이어하기를 요청했다. 전체 기기 보호 설정을 수정해 `usesMemoryProtection`의 물리 RAM ≤4GiB에만 보호 설정을 적용한다. 0(미확인)은 보호, >4GiB는 기존 4스레드/기본 arena·memory pattern·spinning 정책이다. 기준은 초기 보수적 선택이며 기기 전체 실측으로 확정한 값은 아니다.
- `SeparationResumeCache`: decoded PCM+번들 모델 JSON의 스트리밍 SHA-256을 키로 최근 한 곡만 보존한다. `.pending`과 별개인 `.resume`이므로 기존 미완료 출력 정리와 분리된다. 정상 라이브러리 등록 후 해당 캐시를 제거하며 iCloud/기기 백업 대상에서 제외한다. 다른 곡 키를 준비하면 기존 미완료 캐시를 교체한다. 대기열 자체는 메모리 전용이며 자동 복원/재시작은 추가하지 않았다.
- 네이티브 체크포인트 v1: 네 파트 PCM flush 후 offset/입력 길이/version을 atomic rename으로 교체한다. 재개 시 네 파일 길이/offset 정렬/version을 검증하고 미커밋 꼬리를 truncate한다. 앞 청크 하나를 재연산해 overlap tail을 복원한다. 전체 offset이면 추론 없이 FLAC만 재생성한다. 모델/입력 해시가 다른 자료는 재사용하지 않는다. 전원 손실·저장장치 손상 내구성까지 검증한 것은 아니다.
- `checkpoint_tests.cpp`를 MSVC /MD /O2 /utf-8 /fp:strict 및 ORT 1.17.1/기존 FLAC 정적 라이브러리로 컴파일 후 `python ios/scripts/test_checkpoint.py ios/build/native-tests/checkpoint-tests.exe` 실행 PASS. 입력 929313 frames, 619164 frames 완료 뒤 `_Exit(33)`로 실제 프로세스 종료. 한 파트에 미커밋 꼬리를 추가 후 재실행했다. 재개 네 PCM은 처음부터 처리한 결과와 바이트 단위 동일, 완료 체크포인트는 inference=0 및 FLAC 바이트 동일, 3GiB/6GiB 정책 간 PCM 최대 차이 [1,1,1,1]. 결과 폴더 `ios/build/native-tests/checkpoint-875d8434c25e41cfb0a77110b9f80974`.
- 수정한 engine_tests.cpp 재컴파일/실행 PASS: 0/4/6GiB 경계, 체크포인트 유효/짧은 파트/정렬 오류/미지원 버전, 실제 추론·FLAC 왕복·길이·취소·저장 실패. 처음 체크포인트 헤더의 `<string>` 누락 컴파일 오류는 해당 include를 추가해 수정했다.
- Swift XCTest에 입력/모델 해시 구분, 같은 키 유지, 다른 키 교체 및 한 곡 보존 검사를 추가했다. Windows Swift/UIKit 부재로 실행하지 않았다. Swift 진단/캐시와 Apple task_info 경로는 Xcode 검사 필요.
- 새 모델/의존성/대형 리소스 없음. IPA 크기는 미빌드로 미측정이다. 이어하기 PCM은 분당 42,336,000 bytes(약40.4MiB), 설치 파일과 별도 저장 공간이며 현재 처리 중 파일/완성 FLAC/다운로드 캐시의 사용량은 별도다.
- 실기기 검사: Air 3와 XS 보호 모드 기록, 고RAM 기기 기존 모드 기록, 같은 곡 전경 완주·메모리, 홈/잠금 실패 후 수동 재시도, 프로세스 종료 후 같은 입력 재선택 복구, 정상 완료 후 .resume 제거. 기존 0.1.6 자료에 체크포인트가 소급 생성되지는 않는다.

## 0.1.7 (8) 설치 빌드 — 2026-10-20

- 사용자 ‘커밋 푸시 빌드 ipa 생성’ 승인 후 `a870934` 커밋·push. [39427153126](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39427153126): build job 3분 7초 성공. `ios-build-23-1` 다운로드 완료 후 package-unsigned.py 실행.
- 로그의 Swift 큐 CLI PASS, 웹/브리지 PASS, ring/gains/cursor/overlap/silence PASS, DSP 288 points/inverse delta 7.450580596923828e-08 PASS, `ARCHIVE SUCCEEDED` 확인. 새 진단/캐시 Swift와 Apple task_info 네이티브 코드의 기기용 컴파일 통과. 진단/복구 XCTest의 실행을 뜻하지 않는다.
- build_only=true, upload_testflight=false, youtube_smoke=false. 시뮬레이터·유튜브 네트워크·TestFlight 미실행. 앞서 Windows 호스트에서 수행한 실제 추론/프로세스 종료 복구와 이번 Actions 검사를 구분한다.
- IPA `ios/build/free-device-test/BandMixer-0.1.7-test-unsigned.ipa`, 51,333,744 bytes, SHA-256 `58c0dd494a5c47e270dc2abb0a5196665b75b631943b5349992eeadc0badec15`. ZIP CRC·모델 해시·Mach-O 실행 권한 확인. Info.plist 0.1.7/8·최소18.0·iPhoneOS·device family [1,2]·아이콘·UIFileSharingEnabled/LSSupportsOpeningDocumentsInPlace=true 확인.
- 별도 Python 비교로 공유 app.js/app.css·iOS Layout.css·Bridge 소스와 번들 일치, 동봉 .md와 번들 노트 일치 확인. 0.1.6과 모델 JSON/ONNX가 바이트 동일함을 확인. IPA +18,347 bytes, 압축 해제 payload 73,375,137 bytes(+39,793). 실기기 설치 크기/임시 파일 사용량과 구분한다.
- 기존 IPA 보존. 같은 계정으로 iLoader 재서명/덮어 설치. Air 3 전경 완주·메모리·중단 후 같은 입력 재시도·백그라운드 실패율·Diagnostics 회수는 실기기 미검증이다.

## 0.1.8 (9) — 백그라운드 전송과 재시도 소스

- 사용자 확인: 0.1.7 잠금/백그라운드 실패 문구가 ‘작업 취소 / 백그라운드 작업이 만료되었거나 중단 요청 / 중단 시점: 유튜브 음원 다운로드 중’이었다. 따라서 이번 관찰은 다운로드 단계의 continued-processing 만료/중단이며, 추론 실패나 인터넷 단절이 원인이라고 확정하지 않는다. 별도 인터넷 오류도 사용자 보고지만 실제 NSError 코드는 아직 없다.
- Apple 공식 BGContinuedProcessingTask 문서는 자원 제약/낮은 진행률의 종료 가능성을 명시한다. URLSessionConfiguration.waitsForConnectivity는 연결 수립 시에만 적용되며 이미 연결된 이후 단절을 해결하지 않는다. background 세션은 연결을 기다리므로 단순 대기 옵션 추가 대신 OS download task와 AppDelegate의 background-session 이벤트 완료 처리를 구현했다.
- 새 BackgroundAudioDownloads는 하나의 background 세션, serial delegate queue/잠금으로 waiter/task ID/세대 ID를 관리한다. 임시 다운로드 URL이 유효한 delegate 콜백 안에서 완료 오디오를 캐시에 커밋한다. 재시도는 살아 있는 task에 붙거나 완료 캐시를 사용하며, resume data가 있으면 사용한다. 이전 취소 task의 늦은 완료는 새 waiter를 완료하지 않는다. 다른 곡을 시작하면 이전 네트워크 task는 취소한다.
- continued-processing 만료/메모리 경고/전경 전용 경로의 백그라운드 진입은 CPU 작업을 중단하되 OS 다운로드는 보존한다. 앱 내 명시 취소/카드 닫기는 전송도 취소한다. 시스템 UI의 사용자 중단과 만료는 동일 콜백이라 독립 다운로드가 계속될 수 있음을 README/노트에 명시했다. 만료 콜백에서 해당 continued task를 즉시 한 번만 완료 처리해 네트워크/추론 정리를 기다리며 시스템 종료 보고가 지연되지 않게 했다. 늦은 worker 완료는 같은 task를 다시 완료하지 않는다. 자동 CPU 재시작은 없다.
- 실패/중단 링크를 youtube-queue.json에 보관한다. queue item ID를 등록 곡 ID로 사용하고 재실행 시 LibrarySnapshot에 이미 등록된 ID는 제외해 커밋 직후 앱 종료의 중복 등록을 방지한다. 재시도는 failed/cancelled만 waiting으로 바꿔 중복 요청을 무시한다. 기존 라이브러리 스키마/기존 ID는 변경하지 않는다.
- Node 공유 웹 검사/브리지 검사/프리뷰 JS 문법 검사 통과. 3000자 오류 요약, 재시도 버튼/명령·중복 탭 억제, 완료 시 두 패널 숨김, 실패 재시도 카드와 중복 작업 오류 숨김, 기존 Android 단일 작업 제한을 검사했다. 이전 ‘완료 작업 창 유지’ 기대 검사는 새 요구에 맞게 변경했다.
- 320px 가상 브라우저: 오류 두 줄과 재시도/닫기 버튼 표시, queue scrollWidth=clientWidth=177로 가로 넘침 없음 확인. 재시도 클릭→가상 처리→완료 시 queue/job panel hidden 확인. iPad 가로 프리뷰에서도 오류 시나리오 선택/표시 확인. 실제 다운로드·추론·잠금 동작 검증은 아니다.
- Swift CLI QueueChecks에 실패 링크 유지/재시도 ID/중복 재시도/닫기/재실행 복원/완료 등록 제외 검사 추가. XCTest에 취소의 다운로드 보존 정책·짧은 오류·네트워크 코드 보존 검사 추가. Windows에는 Swift/UIKit/Xcode가 없어 실행/컴파일하지 않았다. 새 Archive/IPA는 미생성이다.
- 남은 검사: iPad 실제 잠금 중 다운로드 완료 캐시, 작업 만료 후 버튼 재시도(진행 중 전송/완료 캐시 각각), Wi-Fi 끊기/복구 및 NSURLError 코드, 앱 재실행 대기/중단 복원, 앱 내 취소/닫기, 완주 후 UI 숨김/라이브러리 중복 없음. 강제 종료/재부팅 전 최초 잠금 해제 전 상황과 iOS CPU 자원 회수는 계속 제한이 있다.

## 0.1.8 (9) 설치 빌드 — 2026-10-20

- 사용자 ‘커밋·push 후 IPA 생성’ 승인 후 `8a3209c` 커밋·push. Actions [39434800866](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39434800866) head SHA 일치, build job 2분 45초 성공. `ios-build-24-1` 다운로드 완료 후 package-unsigned.py 실행. 이번 설치 빌드는 한 번 실행했다.
- 로그의 Swift 큐 CLI PASS, 웹/브리지 PASS, ring/gains/cursor/overlap/silence PASS, DSP 288 points/inverse delta 7.450580596923828e-08 PASS, ARCHIVE SUCCEEDED 확인. BackgroundAudioDownloads와 새 Swift 오류/취소/대기열 통합의 기기용 컴파일 통과. XCTest 실행이나 실제 OS 백그라운드 전송 성공을 뜻하지 않는다.
- build_only=true, upload_testflight=false, youtube_smoke=false. 시뮬레이터 XCTest·유튜브 네트워크·TestFlight 미실행. 로컬 node android/tools/test-web.cjs, node ios/scripts/test_bridge.cjs, git diff --check 통과.
- IPA `ios/build/free-device-test/BandMixer-0.1.8-test-unsigned.ipa`, 51,358,274 bytes, SHA-256 `e3e748da8059443750e8fa1a9b52437b9c7f151af178c708d1394c889027e24a`. 포장 스크립트의 ZIP CRC·모델 SHA·Mach-O 0755 검사 통과.
- 별도 Python ZIP/plist 비교로 0.1.8/9·최소18.0·iPhoneOS·family [1,2]·아이콘·문서 공유=true 확인. 번들 app.js/app.css/index.html은 URL 변환/스타일 삽입/줄바꿈 정규화 후 소스와 일치. Layout.css/Bridge.js와 동봉 노트도 일치. 첫 검사는 Bridge.js 경로를 web/로 잘못 지정해 KeyError 후 실제 루트 경로로 수정하여 통과했다. 바이너리/소스 변경은 없었다.
- 이전 모델 JSON/ONNX와 바이트 동일. 0.1.7 대비 IPA +24,530 bytes, 압축 해제 payload 73,430,913 bytes(+55,776). 기존 IPA 보존. Actions 이력 재확인 24건=성공9/실패10/취소5.
- 실기기 미검증: 잠금 중 다운로드 완료 캐시, continued task 만료 후 버튼 재시도/전송 재연결, Wi-Fi 단절/복구, 앱 재실행 대기열, 명시 취소/닫기, 전체 완료 시 창 숨김. 같은 계정으로 iLoader 덮어 설치 후 확인하고 실패하면 Diagnostics와 .ips를 회수한다. 강제 종료/OS 자원 회수까지 계속 처리된다는 보장은 없다.

## 0.1.9 (10) — 백그라운드 진행 보고·중첩 상태 복구 — 2026-10-21

- 사용자 제공 0.1.8/9 last-job.json·previous-job.json은 추론 중 background-expiration-or-user-stop → cancelling → finish(cancelled)였다. 관측 peak 1,000.69/1,006.13MiB, 경고0, thermalState0. 최신 로그 전경 청크 경계 약6~7초/백그라운드 경계33초, 이전 로그 약52초. 사용자 취소와 시스템 만료는 같은 콜백이며 시스템의 자원/저진행률 판단까지 이 로그로 확정하지 않는다. 개인 원본은 저장소에 추가하지 않았다.
- Apple BGContinuedProcessingTask 문서는 자원 부족 시 낮은 진행률 작업 우선 종료 가능성을 명시한다. 고정 모델/ORT 1.17.1 CPU Session.Run은 내부 진행 콜백을 제공하지 않는다. v1.17.1 소스의 노드 VLOG는 Release에서 비활성화되므로 로그 문자열을 파싱하는 방식도 채택하지 않았다. CPU/GPU 공급자·모델·고정 입력 크기·메모리 보호 기준은 유지한다.
- 실제 STFT/역변환 프레임과 FLAC 블록 완료를 기준으로 단계별 진행률 추가. 단계 내 보고는 500ms 간격으로 제한하고 마지막 완료를 보고한다. 전체 진행률은 0..1 및 역행 방지, BG progress는 곡당 1,000,000 단위. 시간만으로 진행률을 올리거나 추론 내부 진행을 추정하지 않는다. 길어진 Session.Run 동안의 갱신 공백은 남는다.
- 완료 청크의 중첩 weights/8채널 tail을 overlap 파일에 기록한다. 1,238,360 bytes(약1.18MiB), atomic 교체 중 임시 사본은 별도다. SHA 입력/모델 부모 키 아래 total/offset/version magic/길이/FNV-1a 체크섬/유한 float를 검증한다. tail 먼저 교체 후 기존 v1 progress를 커밋한다. 둘 사이 종료/누락/손상/offset 불일치는 앞 청크 한 개 재계산으로 복구한다. 기존 완료 곡/진행 marker 형식은 변경하지 않으며 최근 한 곡 정리 정책을 사용한다.
- MSVC 14.51 /O2 /MD /utf-8 /fp:strict, ORT1.17.1 및 기존 FLAC 라이브러리로 checkpoint_tests.cpp/SeparationEngine.cpp 컴파일 후 python ios/scripts/test_checkpoint.py ios/build/native-tests/checkpoint-tests.exe 실행 PASS. 929313 frames 중619164 커밋 후 실제 _Exit(33); uncommitted PCM 꼬리 추가 후 복구. 정상 중첩은 남은2회 추론만 실행, 누락/손상/다른offset은3회(복원용1회 포함). 모든 경로의 네 PCM은 전체 실행과 byte-identical, 완료 체크포인트는 추론0/FLAC byte-identical, RAM3/6GiB 출력 최대 차이[1,1,1,1]. 폴더 ios/build/native-tests/checkpoint-cd637f2cab614647b8fdb12cd87d02c2. 최초 진행률 역행 검사가 부동소수점 합산 경계에서 실패하여 중앙 범위/단조 보정 후 전체 검사를 통과했다.
- engine_tests.cpp/SeparationEngine.cpp 재컴파일 및 engine-tests-stability.exe <고정 모델> android/app/src/test/resources/scnet/input.pcm ios/build/native-tests/background-019-inference PASS: 실제 추론, 새 DSP 단계 보고, 네 FLAC 왕복/길이/취소/저장 실패. Android reference PCM과 직접 NumPy 비교 최대 차이 네 파트 모두1. 새 WAV 출력 없음.
- node android/tools/test-web.cjs, node ios/scripts/test_bridge.cjs, python ios/scripts/prepare.py 및 git diff --check PASS. Diagnostics XCTest에 진행률/단계 경과/최근 표본과 시작·종료 이벤트 별도 보존 검사를 추가했다. Windows UIKit/Xcode 부재로 Swift XCTest와 iOS 컴파일은 미실행. 모델/의존성 추가 없음. IPA 용량은 미빌드로 미측정이다.
- 실기기 남은 검사: 같은 곡 전경/잠금 비교, 시스템 중단 후 재시도 시 resuming 뒤 즉시 다음 청크 실행, Diagnostics의 events/progressFraction/secondsSinceProgress/stageElapsedSeconds 비교, 여러 차례 중단 후 최종 길이/청취. 이번 호스트 결과로 iPad 백그라운드 종료 빈도가 줄었다고 기록하지 않는다. 커밋·push·Actions·IPA 생성은 이번 요청에서 실행하지 않았다.

## 0.1.9 (10) 설치 빌드 — 2026-10-21

- 사용자의 ‘빌드 ipa까지’ 요청에 따라 현재 변경을 `c15709c`로 커밋·push하고 설치 전용 Actions를 한 번 실행했다. [39472465052](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39472465052) head SHA 일치, build job 2분 55초 성공. artifact `ios-build-25-1` 다운로드 완료 후 package-unsigned.py로 포장.
- 로그 Swift 큐 CLI PASS, 웹/브리지 PASS, ring/gains/cursor/overlap/silence PASS, DSP 288 points/inverse delta 7.450580596923828e-08 PASS, ARCHIVE SUCCEEDED 확인. 새 Swift 진단 필드/정밀 BG progress와 C++ DSP/중첩 저장의 기기용 컴파일 통과. 앞서 실행한 Windows 실제 모델 복구 검사와 구분한다.
- build_only=true, upload_testflight=false, youtube_smoke=false. 시뮬레이터 XCTest·유튜브 네트워크·TestFlight 미실행. 성공 빌드로 실기기 잠금/시스템 종료 정책을 검증했다고 기록하지 않는다.
- IPA `ios/build/free-device-test/BandMixer-0.1.9-test-unsigned.ipa`: 51,363,277 bytes, SHA-256 `287e402b6a3c9541955ac033703b9c0ad9af19bad9e2abb8d120513798c037bd`. ZIP CRC·모델 SHA·Mach-O 0755 검사 통과.
- 별도 ZIP/plist 검사: 0.1.9/10·최소18.0·iPhoneOS·family [1,2]·아이콘·문서 공유=true. 공유 JS/CSS/HTML은 URL/스타일 변환 및 줄바꿈 정규화 후 소스 일치, iOS Layout.css/Bridge.js와 동봉 노트도 일치. 이전 모델 JSON/ONNX 바이트 동일.
- 0.1.8 대비 IPA +5,003 bytes, 압축 해제 payload 73,434,877 bytes(+3,964). 기존 IPA 보존. Actions 이력 재확인 25건=성공10/실패10/취소5.
- 같은 계정으로 iLoader 덮어 설치. 실기기 남은 검사: 같은 곡 전경/잠금 처리, 시스템 중단 후 버튼 재시도 비용, 최종 길이/청취, Diagnostics events/progressFraction/secondsSinceProgress/stageElapsedSeconds 회수. 첫 추론 완료 전 종료나 고정 추론 내부 진행률 공백은 계속 제한이다.

## 0.1.10 (11) — 재시도 썸네일·라이브러리 레이아웃 — 2026-10-21

- 재시도 커버 누락 경로 확인: YouTubeDownload의 완료 캐시/기존 전송 복원 분기가 artwork 요청 전에 반환했다. 두 복원 경로와 일반 다운로드가 prepareArtwork를 공유하도록 수정했다. 기존 cover.jpg는 재사용하며, 없으면 메타데이터 URL 또는 검증한 video ID의 YouTube hqdefault.jpg를 요청해 원곡 캐시에 보관한다. 음원 재추출/재다운로드는 커버 요청의 조건이 아니다. CoverArtwork의 이미지 크기/MIME/JPEG 변환·선택 실패 허용 정책을 사용한다.
- 고정 YouTubeKit revision e5b7d0396ce12bf3444f0d209e8436c83373b7af의 YouTubeMetadata.swift에서 thumbnail: Thumbnail? 확인. 공개 fixture 영상 jNQXAC9IVRw의 이미지 HEAD 응답 HTTP200/image/jpeg/15921 bytes 확인. 실제 iPad 다운로드/중단/재시도 썸네일 표시 검증과 구분한다.
- keepsLibraryOpenOnSelection capability를 iOS Bridge/프리뷰에만 추가했다. 공유 웹 곡 선택 콜백은 capability가 true이면 창을 유지하며 Android의 기본 닫기는 유지한다. Node 검사에 iOS 선택 유지/Android 닫기·브리지 capability 검사를 추가 후 PASS.
- CSS 원인: <=1024px drawer z-index1300이 메뉴1100을 덮고, drawer margin/최소폭·넓은 화면의 강제 workspace 100% 너비가 다른 규칙과 섞였다. iOS 전용 CSS에서 메뉴1400·닫기 X 숨김·상단10px/36px 높이의 한 줄 헤더, 좁은 창 margin0/폭 일치, 넓은 창280px/남은 너비 workspace를 설정했다. 미디어 전환 시 너비와 마진 transition을 사용하지 않는다. 곡 삭제 X는 유지한다.
- CUA 프리뷰에서 834x1112 세로로 열기→곡 선택 한 번→제목/선택 변경과 expanded 유지, 1112x834 가로 회전·나란한 배치, 메뉴 클릭 닫기→세로 회전→재열기, 320x640 라이브러리 버튼/목록 표시 확인. Screenshot ios/build/preview-library-020-landscape.png 및 preview-library-020-portrait.png. 첫 localhost 프리뷰는 서버 중지/소켓 제한 및 서버 응답 대기로 실패했고, 해당 작업의 로컬 서버를 127.0.0.1에 로그 리디렉션해 재실행 후 HTTP200/실제 브라우저 표시를 확인했다.
- node android/tools/test-web.cjs, node ios/scripts/test_bridge.cjs, node --check ios/preview/mock.js 및 preview.js, python ios/scripts/prepare.py, git diff --check PASS. XCTest testRetryRecoversMissingYouTubeArtworkWithoutDownloadingAudio 추가: 주입한 이미지 요청으로 오디오 보존/캐시 커버 저장/다음 복원 재사용 검사. Windows UIKit/Xcode 부재로 XCTest·Swift 컴파일은 미실행.
- iPad 실기기 회전/앱 복귀와 실제 중단 후 커버는 미검증. 새 IPA는 미생성이고 현재 설치 파일은0.1.9이다. 커밋·push·Actions 빌드는 이번 수정 요청에서 실행하지 않았다. 기존 완성 곡의 커버 자동 소급은 추가하지 않았다.

## 0.1.10 (11) 설치 빌드 — 2026-10-21

- 한 줄 헤더 수정 후 사용자 ‘ㄱ’ 진행 승인에 따라 `2e0796b` 커밋·push하고 설치 전용 Actions를 한 번 실행. [39503632680](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39503632680) head SHA 일치, build job 3분 15초 성공. artifact `ios-build-26-1` 다운로드 완료 후 package-unsigned.py 포장.
- 로그 Swift 큐 CLI·웹/브리지 PASS, ring/gains/cursor/overlap/silence PASS, DSP288 points/inverse delta7.450580596923828e-08 PASS, ARCHIVE SUCCEEDED 확인. 커버 복구 Swift 코드의 기기용 컴파일 통과. build_only=true/upload_testflight=false/youtube_smoke=false. 시뮬레이터 XCTest·유튜브 네트워크·TestFlight는 미실행.
- IPA `ios/build/free-device-test/BandMixer-0.1.10-test-unsigned.ipa`, 51,373,093 bytes, SHA-256 `412e5c420a638b155096e98eb8647bed4943eecb641a022a62368dfb35496f2d`. ZIP CRC·모델 SHA·Mach-O0755 확인. 별도 ZIP/plist로 0.1.10/11·최소18.0·iPhoneOS·family[1,2]·아이콘·문서 공유=true 확인.
- 공유 JS/CSS/HTML은 URL/스타일 변환·줄바꿈 정규화 후 소스 일치, iOS 한 줄 헤더 CSS/Bridge와 동봉 노트 일치. 모델 JSON/ONNX는 이전과 바이트 동일. IPA +9,816 bytes, 압축 해제 payload73,455,844 bytes(+20,967). Actions 이력26건=성공11/실패10/취소5. 이전 IPA 보존.
- 최종 한 줄 헤더 프리뷰 스크린샷은 ios/build/preview-library-header-020.png. 세줄·제목·곡 수 가로/세로 한 줄 표시를 확인했다. 실제 iPad 커버 복구/선택 유지/메뉴·회전·복귀는 미검증. 같은 계정으로 iLoader 덮어 설치해 확인한다.


## 0.1.11 (12) AAC 저장 변경 — 2026-10-23

- 새 곡은 네이티브 `BandMixerSeparatePcm`으로 기존 v1 체크포인트 PCM까지 처리한 뒤 Swift `AVAudioFile`로 AAC-LC 128kbps M4A를 저장한다. 원래 프레임 수는 선택 필드 `sourceFrames`로 기록하며, 기존 FLAC 기록은 필드 없이 유지한다. 등록 전 실제 PCM 디코딩 길이를 검사한다.
- Windows: `cmd /d /c ios\build\native-tests\build-stability.cmd` 후 `engine-tests-stability.exe <model.json의 모델> android/app/src/test/resources/scnet/input.pcm <새 결과 폴더>` PASS. PCM 전용 실제 SCNet 추론에서 FLAC 미생성, 완료 체크포인트의 재추론 없는 기존 FLAC 저장/왕복, 길이·취소·저장 실패를 확인했다. 결과: `ios/build/native-tests/aac-pcm-271443fbc0a8409db420067409d4e745`.
- `node ios/scripts/test_bridge.cjs`, `.venv/Scripts/python.exe -B ios/scripts/prepare.py` PASS. 새 AAC 프레임 경계/임펄스 정렬/등록과 재읽기/취소/쓰기 실패/실제 분리 결과 정리 XCTest를 추가했다. Apple AAC 인코더 검사는 Windows에서 실행할 수 없어 macOS 검사 대기다.
- 실기기 청취·재생/탐색/반복·백그라운드·실제 저장 용량은 미검증이다. 최종 압축 파트 외에 재생 캐시/이어하기 PCM은 별도 임시 공간을 사용한다. Android 소스와 빌드는 보류했다.
- `cmd /d /c ios\build\native-tests\build-checkpoint.cmd` 후 `.venv/Scripts/python.exe -B ios/scripts/test_checkpoint.py ios/build/native-tests/checkpoint-tests.exe` PASS. 929313프레임 중 619164프레임에서 실제 프로세스를 종료하고 미커밋 꼬리·중첩 자료 누락/손상/불일치 후 복구 PCM이 전체 실행과 바이트 동일했다. 정상 중첩은 남은 2회 추론, 완료 체크포인트는 추론 0회, RAM 정책 간 최대 PCM 차이는 네 파트 모두 1이었다. Windows 호스트 검사이며 iOS 강제 종료/백그라운드 검증은 아니다.
- 첫 macOS 실행 [39910782133](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39910782133)은 iOS 18/26의 각 16개 검사 중 14개 통과·YouTube 1개 생략·용량 상한 1개 실패였다. AAC 프레임 경계·임펄스 정렬·취소/쓰기 실패·기존 FLAC 기준 비교는 통과했다. 실제 1초 분리 결과 합계 288854 bytes가 컨테이너 고정 비용을 거의 허용하지 않은 96384 bytes 상한을 넘었다. 오디오 payload/컨테이너 비용과 명목 비트레이트를 AudioFile 속성으로 분리 측정하고, 30초 비정렬 길이 자료로 용량과 실제 디코딩 길이를 확인하도록 검사를 보완한다. Archive는 실패한 검사 이후 실행하지 않았으며 첫 실행을 성공으로 기록하지 않는다.

### 0.1.11 (12) macOS 검사와 설치 파일

- 사용자 승인으로 iOS 변경만 `e6b5503`, 용량 검사 보완은 `9664143`에 커밋·push했다. PC 변경은 로컬에만 남겼고 Android 코드 변경·빌드는 하지 않았다. 두 번째 [Actions 실행 39911887843](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39911887843), artifact `ios-build-28-1`, head SHA `966414355b2162ef75b7939a62f8577e5aaa7546` 일치·성공.
- `bash ios/scripts/test-simulators.sh`: iOS 18/26 각각 17개 검사 중 16개 통과·YouTube 네트워크 1개 생략·실패 0. AAC 프레임 경계(1/1023/1024/1025/176437), 임펄스 시작/끝 정렬, 30초 비정렬 길이 인코딩/실제 디코딩, 취소·쓰기 실패, 새 곡 등록/재읽기·완료 PCM 보존, 기존 FLAC/Android 기준 비교, 웹/브리지와 기존 복구 검사 통과. 유튜브 코드는 변경하지 않았고 실앱의 동작 확인과 자동 네트워크 검사를 구분한다.
- 두 OS 실측 동일: 30.000839초 시험 자료 단일 M4A 430805 bytes(오디오 payload373461 bytes, 실제 payload bitrate99358bps). 1초 실제 모델 분리의 4파트 합계288854 bytes(payload59478 bytes). 두 자료에서 관찰한 컨테이너 비용은 파일당57344 bytes다. 인코더 목표는128000bps이며 실제 평균은 자료에 따라 달라진다. 실제 음악 전체의 음질/용량 또는 실기기 속도로 일반화하지 않는다.
- `ARCHIVE SUCCEEDED`; build_only=false/upload_testflight=false/youtube_smoke=false. Archive 다운로드 후 `.venv/Scripts/python.exe -B ios/scripts/package-unsigned.py ios/build/github-39911887843/build/BandMixer-unsigned.xcarchive ios/build/free-device-test/BandMixer-0.1.11-test-unsigned.ipa` 성공. IPA51381770 bytes, SHA-256 `8b2e22c58d4216fa14b2a9db5a474ce80851a662f3da6233b6fb5a34be1a902f`.
- ZIP CRC·모델 SHA·Mach-O0755·버전0.1.11/12·최소iOS18.0·iPhoneOS·family[1,2] 확인. 동봉 노트와 ZIP의 노트는 바이트 동일, 로컬 소스 패치 노트와는 줄바꿈 정규화 후 동일하다. 최초 원시 바이트 비교는 Windows CRLF/원격 LF 차이로 실패했고 텍스트 정규화 후 확인했다. 이전0.1.10 IPA의 모델 JSON/ONNX와 바이트 동일, IPA+8677 bytes. 이전 IPA 보존.
- 실기기 청취·새 곡 분리 후 용량·네 파트 동기화/탐색/반복·백그라운드·기존 곡의 실제 기기 재생은 별도 사용자 확인 대상이다. 같은 계정으로 iLoader 재서명/덮어 설치한다. TestFlight/스토어 배포는 하지 않았다.

## 저메모리 기기 보호와 명시 취소 캐시 정리 — 2026-10-23

- 기존 저메모리 보호 대상(물리 RAM 4GiB 이하)은 분리 전 재생 준비를 취소하고 종료까지 기다린다. 재생 엔진·피더·재생 PCM 캐시를 정리하고 분리 중 새 재생/곡 디코딩을 막는다. 취소·오류 직후 자동 재생 준비도 억제하며 사용자가 재생하면 다시 준비한다.
- 모델 해시, PCM 디코딩/체크포인트 해시, AAC 인코딩은 작은 블록마다 autoreleasepool을 비운다. YouTube 추출 객체는 전송 전 별도 함수 범위에서 해제한다. 모델·고정 추론 입력·네 파트·AAC 비트레이트·원래 프레임 검증은 유지한다. 메모리 경고는 계속 작업을 중단하며 재시도 자료를 보존한다.
- 사용자 취소는 현재 곡만 중단하고 남은 곡을 대기로 유지한다. 실제 작업과 URLSession 전송 종료 후 해당 작업의 `.pending`, 소유자 ID가 일치하는 `.resume`, 다른 대기 곡이 참조하지 않는 `.downloads`를 삭제한다. 삭제 실패는 보고한다. 대기열에서 작업을 제거할 때도 같은 정리를 적용한다.
- 전송 ID와 삭제 상태를 검사하고 기존 transfer.json이 있는 경로만 콜백에서 사용한다. 취소 뒤 늦은 완료/이어하기 콜백으로 디렉터리를 재생성하지 않는다. 참조 없는 다운로드 잔여물도 다음 작업 시작/명시 삭제 시 정리한다. 기존 소유자 없는 체크포인트는 같은 음원 재시도 시 인계한다. 완료 곡과 원본 사용자 파일은 정리 대상이 아니다.
- `WorkCacheTests.swift`에 소유권/기존 체크포인트, 경로 경계, 늦은 콜백, 참조 보존, 대기열 삭제, 취소 종료 순서, 메모리 중단/명시 취소 우선순위, 현재 곡만 취소, 재생 준비 종료, AAC 세부 진단 검사를 추가했다. macOS XCTest 실행 전이며 실기기 안정성의 증거로 간주하지 않는다.
- Windows의 `node ios/scripts/test_bridge.cjs`, `git diff --check` 통과. Swift/Xcode는 로컬에 없어 macOS 검사로 확인한다. 별도 PC/Android/UI 작업의 로컬 변경은 이번 커밋에서 제외한다. Android 빌드는 하지 않는다.

### macOS 검사·설치 파일

- iOS 변경만 `ed9251d`, 추가 객체 해제/삭제 경합 보완은 `7f95f46`으로 커밋·push했다. 첫 실행39941555583은 최종 보완 소스로 교체하기 위해 준비 단계에서 취소했다. 최종 [Actions 39941775166](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39941775166)은 head SHA `7f95f4690f600096662f41fbdbe49a5ac12587e2` 일치·성공이며 artifact는 `ios-build-30-1`이다.
- `bash ios/scripts/test-simulators.sh`: iOS18/26 각각 27개 검사 중26개 통과·YouTube 네트워크1개 생략·실패0. 새 WorkCacheTests10개는 두 OS에서 모두 통과했다. 취소 종료 순서/캐시 삭제/현재 곡만 취소/남은 대기 자료 보존/이전 콜백 차단/기존 체크포인트 인계를 확인했다. 네트워크 없이 파일과 주입한 콜백으로 검사했으며, 시뮬레이터의 nsurlsessiond 연결 경고가 있어 실제 백그라운드 전송 취소 성공을 뜻하지 않는다. 새 검사 문자열 읽기2곳의 iOS18 deprecated 경고도 남으며 컴파일 오류는 없었다.
- 브리지·큐 CLI·기존 네이티브 DSP 검사 및 기존 AAC/실제 모델/FLAC 회귀 검사 통과. `ARCHIVE SUCCEEDED`; build_only=false/upload_testflight=false/youtube_smoke=false. 로그 `ios/build/memory-cache-39941775166.log`.
- `package-unsigned.py`로 `ios/build/free-device-test/BandMixer-0.1.11-memory-cache-test-unsigned.ipa` 생성. 버전은0.1.11/12이며 이전 IPA와 파일명을 구분했다. 51403116 bytes, SHA-256 `95c7bb33a38ca6df7dee0615843031f84fbbb48a4c90adb1690ca7b3c58f37f5`. ZIP CRC·Mach-O0755·iPhoneOS·최소18.0·family[1,2]·문서 공유 확인. 웹/브리지/레이아웃/동봉 노트는 빌드 커밋 소스와 줄바꿈 정규화 후 일치하고 모델은 이전0.1.11 IPA와 바이트 동일하다. 검증 JSON은 IPA 옆 `.verification.json`이다.
- 실기기 미검증: iPad Air3에서 같은 곡 반복 분리의 메모리 최고치/완료 여부, 실제 다운로드와 분리 중 명시 취소→임시 공간 감소→같은 링크 새 다운로드, 메모리 중단→완료 구간 재사용, 남은 대기 곡 재개. 전송 종료·파일 삭제 실패는 사용자에게 표시하며 임시 공간 감소 수치는 실기기에서 측정한다. 소유자 없는 기존 체크포인트는 같은 음원 재시도 시 인계하므로 이전 캐시 전체의 일괄 삭제를 의미하지 않는다. 같은 계정으로 위 IPA를 iLoader 재서명/덮어 설치한다.

## 0.1.12 (13) 통합 소스·파이프라인 인계 — 2026-10-23

- 사용자 요청으로 앞선 메모리/캐시 변경에 별도 태스크의 iOS 화면 변경을 통합했다. 보조 설명/정상 subtitle 숨김, 컨트롤 길게 누르기 기본 선택·콜아웃 억제, URL/곡명 텍스트 선택·붙여넣기 보존이다. iOS 전용 Layout.css/Presentation.js와 준비·프리뷰 연결, 독립 JS 검사를 포함한다. Android 공유 웹은 수정하지 않았다.
- `ios/project.yml`을0.1.12/13으로 올리고 해당 패치 노트를 작성했다. 기존 Actions가 실행하는 `test_bridge.cjs`에서 `test_presentation.cjs`도 호출하도록 연결했다. 이번 요청은 커밋·푸시까지만이다. 통합본의 새 Actions·Archive·IPA 포장은 실행하지 않았고 0.1.11 파일을 통합본으로 보고하지 않는다.
- `node ios/scripts/test_presentation.cjs`, `node ios/scripts/test_bridge.cjs`, `node android/tools/test-web.cjs`, `node --check`(Presentation.js·preview.js·test_presentation.cjs), `.venv/Scripts/python.exe -B ios/scripts/prepare.py`, `git diff --check` 통과. 준비된 리소스의 표시 JS/CSS/노트 복사와 HTML 연결·버전 항목을 확인한다. 공유 웹 검사는 Android APK 빌드가 아니다.
- 루트 `AGENTS.md`/README에서 `BUILD_PIPELINES.md`로 연결한다. PC 런타임 동기화→검사→NSIS, Android 검사→APK→실기기, iOS 소스 SHA→macOS 검사→Archive→IPA→동봉 리소스/해시 검증 및 인계 양식을 기록했다. PC/Android의 별도 미완료 소스·패치 노트 검사 변경은 이번 커밋에서 제외한다. 문서의 조건부 검사는 대상 리비전에 해당 스크립트/태스크가 있는지 확인한다.
- 다음 담당자는 푸시된 통합 커밋을 확인하고 `BUILD_PIPELINES.md`의 iOS 기본 옵션(build_only=false/upload_testflight=false/youtube_smoke=false)으로 시작한다. 실제 화면·길게 누르기·붙여넣기·드래그·회전, Air3 메모리·반복 분리·취소 공간 회수는 미검증이다. PC/Android 빌드는 이번 작업에서 수행하지 않는다.
- 첫 push는 GitHub OAuth 인증의 workflow scope 부족으로 거절됐다. 워크플로 YAML은 원래 내용으로 유지하고 기존 브리지 검사 진입점에서 새 검사를 호출하는 방식으로 보완했다. `node ios/scripts/test_bridge.cjs`에서 브리지·화면 검사 모두 통과한 뒤 다시 push한다.

### 0.1.12 (13) macOS 검사와 설치 파일

- 사용자 '프로젝트 내부 지침 참고해서 IOS 빌드 IPA 생성 해보자' 요청에 따라 푸시된 소스 `9e3b2d2`를 대상으로 Actions 워크플로를 실행했다.
- 실행 [39945935226](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39945935226), artifact `ios-build-31-1`, head SHA `9e3b2d26ef36480608143e8b94375d9e5858eeb5` 일치 및 7분 56초 성공.
- 옵션: `build_only=false`, `upload_testflight=false`, `youtube_smoke=false`.
- `bash ios/scripts/test-simulators.sh`: iOS 18/26 시뮬레이터 각각 27개 검사 중 26개 통과·YouTube 네트워크 1개 명시적 생략·실패 0개.
  - AppTests 17개(YouTube 1개 생략, 웹/브리지/화면/인코딩/길이/취소/저장) 및 WorkCacheTests 10개(소유권, 캐시 정리, 대기열, 취소 순서) 모두 통과.
- 브리지/화면 검사, 큐 CLI, 컴파일한 네이티브 DSP 회귀 검사 통과 및 `** ARCHIVE SUCCEEDED **` 확인. 로그 `ios/build/actions-39945935226.log`.
- `ios/scripts/package-unsigned.py`로 `BandMixer-0.1.12-test-unsigned.ipa` 및 동봉 `.md` 생성:
  - 절대 경로: `F:\workspace\BandMixer_Mk2\ios\build\free-device-test\BandMixer-0.1.12-test-unsigned.ipa`
  - 크기: 51,404,918 bytes (51.4MB)
  - SHA-256: `cf2791bdf456739100cc1a0efecd9b0e43c412fe16f0ee50dd8403ba96918685`
  - 서명 상태: unsigned (개인 테스트용 미서명 IPA, iLoader에서 동일 계정으로 재서명 필요)
- 무결성 검증:
  - ZIP CRC 무결성 통과 (`testzip() is None`)
  - Info.plist 검증: CFBundleShortVersionString `0.1.12`, CFBundleVersion `13`, CFBundleSupportedPlatforms `['iPhoneOS']`, MinimumOSVersion `18.0`, UIDeviceFamily `[1, 2]`, UIBackgroundModes `['audio', 'processing']`, UIFileSharingEnabled/LSSupportsOpeningDocumentsInPlace `true`
  - Mach-O 실행 파일 권한 `0755` 확인
  - 모델 무결성: `scnet_cpu.onnx` 해시가 번들 `model.json`의 SHA-256과 일치하며 이전 빌드와 동일
  - 번들 웹 자원 일치: `app.js`, `app.css`, `index.html`, `ios-presentation.js`, `ios-layout.css`, `Bridge.js`, `patch-notes.md`가 LF 정규화 후 빌드 소스와 일치
  - 검증 JSON: `ios/build/free-device-test/BandMixer-0.1.12-test-unsigned.verification.json`
- 직접 확인하지 못한 실기기 동작:
  - iPhone/iPad 실기기에서의 마스터 볼륨 길게 누르기 회색 박스 억제, 유튜브·곡명 텍스트 선택/붙여넣기 동작
  - 볼륨 슬라이더 터치/드래그 및 페이지 스크롤 감각
  - Air 3 등 4GiB 이하 저메모리 기기에서의 반복 분리 메모리 보호 동작 및 사용자 취소 시 임시 공간 회수
  - 실제 기기 스피커/이어폰 청취 및 음질/동기화
