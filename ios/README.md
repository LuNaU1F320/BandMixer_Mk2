# BandMixer Mk2 iOS · iPadOS

Swift·WKWebView와 C++ 오디오 코어를 사용하는 iPhone·iPad 공용 앱입니다. Android 웹 화면·SCNet 모델·테스트 기준 데이터를 빌드할 때 복사하며 Android와 PC 원본은 변경하지 않습니다.

| 기기/OS | 음원 분리 | 음악 재생 |
|---|---|---|
| iPhone XS · iOS 18 | 전경 처리, 자동 잠금 방지, 실제 백그라운드 진입 시 취소 | 백그라운드 재생 |
| iPad Air 3 · iPadOS 26.7 | `BGContinuedProcessingTask` CPU 처리, 시스템 거절 시 전경 전환 | 백그라운드 재생 |

**현재 통합 소스는 0.1.12 (13)이며 아직 빌드하지 않았습니다.** 메모리·캐시와 화면 수정을 함께 포함합니다. 다음 담당자는 [빌드 파이프라인](../BUILD_PIPELINES.md)의 iOS 절차로 검사·Archive·IPA 포장을 수행합니다.

기존 개인 설치 파일 중 메모리·캐시 수정본은 `ios/build/free-device-test/BandMixer-0.1.11-memory-cache-test-unsigned.ipa`입니다. [실행 39941775166](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39941775166), 소스 `7f95f46`: iOS18/26 각각27개 검사 중26개 통과·유튜브 네트워크1개 생략·실패0, 기기용 Archive·IPA 무결성 검사 성공. 표시·길게 누르기 화면 수정은 포함되지 않았습니다. 이전 AAC 수정본 `BandMixer-0.1.11-test-unsigned.ipa`도 보존합니다. 두 파일 모두 버전0.1.11/12이므로 파일명과 소스 리비전으로 구분합니다. 새 곡은 AAC-LC 128kbps 목표 M4A로 저장하고 기존 FLAC 곡은 유지합니다. 실기기 청취·메모리·취소 공간 회수는 별도입니다. 전체 이력은 [PATCH_NOTES.md](PATCH_NOTES.md), 근거는 [VALIDATION.md](VALIDATION.md)를 참고하세요.

**아이콘을 적용한 0.1.1 (2)는 Actions 실행 [39185740468](https://github.com/LuNaU1F320/BandMixer_Mk2/actions/runs/39185740468)에서 iOS 18·26 시뮬레이터 검사와 서명 없는 기기용 Archive를 통과했습니다.** 각 OS에서 웹/브리지, 실제 SCNet·FLAC·Android 기준 비교, 라이브러리 복구, 설정과 URL 검사를 통과했습니다. 이 실행은 유튜브 네트워크 검사를 명시적으로 생략했습니다. 별도 GitHub 검사에서는 YouTube가 봇 확인을 요구해 거절했으나, 사용자는 기존 버전에서도 기기의 유튜브 처리가 동작한다고 확인했습니다. 사용자 확인과 자동 검사 결과를 구분합니다. Apple 배포 서명·TestFlight 및 두 기기의 백그라운드 상세 검사는 미검증입니다. 상세 결과는 [VALIDATION.md](VALIDATION.md)에 기록합니다.

## 구현 내용과 제한

- 0.1.2 (3): 새 유튜브 분리 시 썸네일을 선택적으로 저장합니다. 재생 화면의 커버를 누르면 사진 보관함에서 한 장을 골라 변경할 수 있습니다. 선택한 사진은 긴 변 1024px 이하 JPEG로 앱에 복사하며 원본 사진은 수정하지 않습니다. 사진 선택 취소·저장 실패 시 기존 커버를 유지하고, 썸네일 다운로드 실패는 음원 분리를 중단하지 않습니다. 기존 곡의 썸네일은 자동 소급하지 않으며 사진 선택으로 지정할 수 있습니다.

- 파일 선택·유튜브 URL → 44.1kHz 스테레오 PCM → SCNet CPU 추론 → 4파트 AAC-LC 128kbps M4A 저장(0.1.11 소스부터). 기존 FLAC 곡은 그대로 재생합니다.
- 보컬·드럼·베이스·나머지 순서, 기존 Android와 같은 정규화/STFT/역변환/10% 중첩 합성. 모델 크기·SHA-256을 빌드와 실행 시 검사합니다.
- C++ ONNX API의 실행 취소 기능을 사용합니다. Objective-C API에 없는 추론 종료를 연결하기 위해 `onnxruntime-c` 1.17.1을 사용하며 CPU 공급자만 등록합니다.
- 청크 단위 추론과 스트리밍 AAC 저장. 일반 오디오는 AVAudioConverter로 변환하며 기존 표준 FLAC은 libFLAC으로 디코딩합니다.
- 네 파트를 공통 위치로 읽고 단일 실시간 출력에서 혼합합니다. 볼륨·뮤트는 이미 큐에 들어간 음원에도 반영됩니다. 배속 0.5~1.5, 탐색·전체 반복·A/B 반복을 지원합니다.
- 실시간 콜백에는 파일 I/O·동적 할당·락이 없습니다. 전화 및 오디오 출력 변경 시 재생을 멈춥니다.
- YouTubeKit 로컬 추출만 사용합니다. 외부 추출 서버는 사용하지 않습니다. M4A 스트림이 없거나 서버 변경으로 추출기가 실패하면 오류를 표시합니다. 최대 3회 시도하며 같은 주소의 길이·검증자를 확인할 수 있을 때만 이어받습니다.
- 라이브러리는 저장 성공 후 메모리 상태를 발행합니다. 네 압축 파트의 길이 검사와 라이브러리 기록이 완료되어야 곡이 등록됩니다. 취소 시 이전 완료 곡과 선택한 원본은 보존합니다.
- 앱이 종료되면 다음 시작에서 `.pending` 및 표시된 미완료 결과를 정리합니다. 메모리·시스템 중단의 최근 한 곡은 완료한 청크를 재사용하며 사용자 명시 취소는 해당 자료를 제거합니다. 플랫폼 간 저장 데이터 이전·WAV 라이브러리 가져오기/일괄 변환은 포함하지 않습니다.
- 분리 작업은 화면과 독립적으로 소유합니다. iOS 26 이상에서도 시스템이 작업을 중단할 수 있으며 강제 종료 후 자동 재개는 지원하지 않습니다. 잠금 중 읽기를 위해 앱 파일은 최초 기기 잠금 해제 후 접근 가능한 보호 방식을 사용합니다.

## Windows에서 GitHub Actions 실행

1. 변경 파일을 검토하고 GitHub에 commit/push합니다. 워크플로 추가에는 GitHub 인증의 `workflow` 권한이 필요할 수 있습니다. GitHub Desktop을 사용하거나 `gh auth refresh -h github.com -s workflow`로 인증을 갱신합니다.
2. 저장소 **Actions → iOS app build and TestFlight → Run workflow**를 선택합니다.
3. 처음에는 `upload_testflight=false`, `youtube_smoke=false`로 실행합니다. 비공개 저장소의 macOS 사용량·산출물 저장량은 계정 무료 할당량을 사용합니다.
4. 워크플로는 `macos-15`의 Xcode 26.2를 선택합니다. 모델·의존성 준비 후 DSP/브리지 검사, iOS 18 iPhone 및 iOS 26 iPad 시뮬레이터 검사를 실행합니다. 필요한 런타임이 없으면 생략하지 않고 실패합니다.
5. `BandMixer-unsigned.xcarchive`는 서명 없는 빌드 확인용이며 아이폰에 바로 설치할 수 있는 IPA가 아닙니다.
6. `youtube_smoke=true`를 선택하면 Android와 같은 공개 19초 영상의 로컬 추출·M4A 다운로드·디코딩을 추가 검사합니다. 기본 실행에서는 이 네트워크 검사만 명시적으로 생략합니다.

로그와 `.xcresult`, 잠금 파일, Archive는 3일간 Actions artifact로 보존합니다. 시뮬레이터 성공은 실제 A12 기기의 성능·백그라운드 정책을 보증하지 않습니다.

## 무료 계정으로 개인 기기에 설치

지인이 본인 무료 Apple 계정으로 IPA를 서명하고 설치하는 단계별 안내는 [무료 계정 iLoader 설치 가이드](FREE_ACCOUNT_ILOADER_GUIDE.md)를 참고하세요.

설치 파일을 만드는 실행에서는 Actions의 `build_only=true`, `upload_testflight=false`, `youtube_smoke=false`를 선택합니다. 이 경우 시뮬레이터 검사를 생략하고 기기용 Archive를 생성합니다. 기본값 `build_only=false`는 기존 iOS 18/26 검사를 유지합니다. 설치용 빌드 성공을 생략한 시뮬레이터 검사 통과로 기록하지 않습니다.

유료 개발자 가입 없이 현재 Archive를 IPA로 묶고 Windows의 [iLoader](https://iloader.app/)에서 본인의 무료 Apple 계정으로 서명·설치할 수 있습니다. iTunes의 기기 연결 지원이 필요하며, 기기를 USB로 연결하고 신뢰한 뒤 `Import IPA`에서 설치 파일을 선택합니다. 계정 로그인과 2단계 인증은 프로그램에서 직접 진행합니다. 설치 후 기기의 개발자 모드 및 개발자 신뢰 설정을 확인합니다. 무료 서명은 7일마다 갱신해야 합니다.

Actions artifact를 내려받은 뒤 Windows에서 포장하는 예 (`actions-current`는 실제 내려받은 artifact 폴더로 바꿉니다):

```powershell
.venv/Scripts/python.exe ios/scripts/package-unsigned.py ios/build/actions-current/build/BandMixer-unsigned.xcarchive ios/build/free-device-test/BandMixer-0.1.2-test-unsigned.ipa
```

포장 도구는 기존 출력 파일을 덮어쓰지 않으며, 기기용 Archive 여부·ZIP CRC·모델 해시·실행 권한을 검사합니다. 원본 Archive를 수정하지 않습니다. 만들어진 IPA는 개인 계정으로 다시 서명해야 설치할 수 있습니다.

2026-10-19에 이 PC의 AltServer 1.8.0.0과 기존 iCloud에서 Apple 인증 오류가 보고되어 iLoader 대안을 안내했고, 이후 사용자가 "테스트는 되었음"이라고 보고했습니다. 세부 기기·검사 항목은 확인되지 않았습니다. 무료 설치 성공을 백그라운드 분리나 유튜브 성공으로 간주하지 않습니다.

## Apple 서명과 TestFlight 설정 (선택)

Apple Developer Program 유료 가입과 App Store Connect 접근 권한이 필요합니다. 가입·약관 동의·키 발급은 계정 소유자가 수행합니다. 비밀 키를 채팅이나 Git에 붙이지 않습니다.

1. Apple Developer에서 명시적 App ID를 등록하고 App Store Connect에 iOS 앱을 만듭니다. 기본 Bundle ID는 기존 Android 식별자와 같은 `app.bandmixer.mk2`입니다. 다른 ID를 등록했다면 GitHub 변수 `IOS_BUNDLE_ID`에 그 값을 설정합니다.
2. Windows OpenSSL로 CSR과 개인 키를 생성하고 Apple Distribution 인증서를 발급합니다.
3. 해당 App ID의 App Store Connect 배포 프로비저닝 프로파일을 생성합니다. CPU 백그라운드 작업에는 GPU 권한을 추가하지 않습니다.
4. App Store Connect API 키를 발급하고 아래 변수·Secrets를 저장소 설정에 추가합니다.

| 종류 | 이름 | 내용 |
|---|---|---|
| Variable | `IOS_TEAM_ID` | Apple Team ID |
| Variable | `IOS_BUNDLE_ID` | 기본 ID를 변경했을 때 등록한 Bundle ID |
| Secret | `IOS_CERTIFICATE_BASE64` | 개인 키가 포함된 배포 인증서 P12의 Base64 |
| Secret | `IOS_CERTIFICATE_PASSWORD` | P12 암호 |
| Secret | `IOS_PROFILE_BASE64` | 배포 `.mobileprovision`의 Base64 |
| Secret | `ASC_KEY_ID` | App Store Connect API Key ID |
| Secret | `ASC_ISSUER_ID` | API Issuer ID |
| Secret | `ASC_PRIVATE_KEY_BASE64` | API `.p8` 파일의 Base64 |

PowerShell에서 파일을 출력하지 않고 Secret으로 전달하는 예:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('F:\서명자료\distribution.p12')) | gh secret set IOS_CERTIFICATE_BASE64 -R LuNaU1F320/BandMixer_Mk2
gh secret set IOS_CERTIFICATE_PASSWORD -R LuNaU1F320/BandMixer_Mk2
```

CSR/P12 생성 예시는 별도 안전한 로컬 폴더에서 직접 실행합니다. OpenSSL은 Git 설치 버전도 사용할 수 있습니다.

```powershell
& 'C:/Program Files/Git/usr/bin/openssl.exe' req -new -newkey rsa:2048 -nodes -keyout distribution.key -out distribution.csr
# CSR로 Apple 인증서를 발급받은 후:
& 'C:/Program Files/Git/usr/bin/openssl.exe' x509 -inform DER -in distribution.cer -out distribution.pem
& 'C:/Program Files/Git/usr/bin/openssl.exe' pkcs12 -export -inkey distribution.key -in distribution.pem -out distribution.p12
```

5. `upload_testflight=true`로 워크플로를 실행합니다. 테스트 통과 후 인증서·프로파일을 임시 키체인에 적용해 Archive/Export/Upload합니다. 키체인과 임시 키는 종료 시 정리합니다.
6. 업로드 접수 뒤 App Store Connect의 처리 결과·암호화 분류·내부 테스트 그룹을 확인합니다. 본인을 내부 테스터로 추가하고 두 기기의 TestFlight에서 같은 빌드를 설치합니다. 업로드 접수와 설치 가능 상태는 별도 확인입니다.

## macOS에서 수동 실행할 경우

Windows에서는 실행하지 않습니다. Actions와 같은 macOS/Xcode 환경용입니다.

```bash
export DEVELOPER_DIR=/Applications/Xcode_26.2.app/Contents/Developer
python3 ios/scripts/prepare.py
python3 ios/scripts/dependencies.py
bash ios/scripts/build-flac.sh
ios/build/deps/xcodegen generate --spec ios/project.yml
cd ios
bundle install
bundle exec pod install
cd ..
bash ios/scripts/test-simulators.sh
```

버전·리비전 및 다운로드 해시는 `dependencies.json`, `Podfile`, `Gemfile`, `project.yml`에 있습니다. `Podfile.lock`과 `Gemfile.lock`은 실제 macOS 의존성 설치 결과를 저장소에 고정했습니다. 생성 프로젝트·Pods·산출물은 무시된 생성 폴더에 둡니다.

## 두 기기의 수동 검사

- TestFlight 설치·실행·업데이트 후 기존 iOS 라이브러리 보존.
- 파일과 일반/단축/Shorts URL로 다운로드 → 분리 → 네 파트 AAC/M4A 저장 → 실제 청취 및 기존 FLAC 재생.
- 짧은 파일 → 1분 → 일반 곡 순서로 `performance.json`의 단계별 시간, 메모리·발열·응답성 확인.
- 볼륨·뮤트·배속·탐색·전체 반복·A/B 반복, 전화·이어폰 해제, 잠금 후 음악 재생.
- XS: 분리 중 홈 이동·잠금 시 미완료 곡을 등록하지 않고 중단하며 재시도 가능.
- Air 3: 분리 중 홈 이동·다른 앱 사용·잠금 상태에서 진행·완료 확인. 시스템 UI 취소와 앱 복귀 시 중복 작업이 없는지 확인.
- 강제 종료 후 다시 실행해 이전 완료 곡이 보존되고 미완료 작업 정리·재시도 안내가 나타나는지 확인.

공식 근거: [Apple 백그라운드 처리](https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados), [GitHub 서명](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications), [ONNX iOS](https://onnxruntime.ai/docs/build/ios.html), [YouTubeKit](https://github.com/alexeichhorn/YouTubeKit), [libFLAC 라이선스](https://www.xiph.org/flac/license.html).

## 버전별 패치 노트

변경 이력 원본은 [PATCH_NOTES.md](PATCH_NOTES.md)입니다. 버전/빌드 번호를 올릴 때 해당 항목을 먼저 작성합니다. `prepare.py`가 현재 항목의 존재/중복을 검사하고 앱 리소스로 복사합니다. `package-unsigned.py`는 이를 IPA와 같은 이름의 `.md`로 함께 내보냅니다. 빌드 완료 후 성공 실행·IPA 해시와 실제 검사 범위를 노트/VALIDATION에 갱신합니다. 실패·취소 및 실기기 미검증 항목은 별도로 기록합니다.

## 유튜브 순차 처리 대기열 (0.1.6)

‘유튜브 링크로 분리하기’에서 링크를 한 줄에 하나씩 넣고 ‘대기열에 추가’를 누릅니다. 처리 중에도 추가할 수 있으며 다운로드→분리→저장/등록을 한 곡씩 수행합니다. 대기 항목은 제거할 수 있습니다. 일반 실패는 이유를 목록에 남기고 다음 곡을 진행합니다. ‘대기열 중단’ 또는 시스템 중단은 현재 곡을 중단하고 남은 링크를 보관하며 ‘대기열 다시 시작’으로 이어갑니다. 실패/중단 곡은 같은 링크로 다시 추가하면 완료 다운로드 캐시를 재사용합니다.

대기열은 앱 실행 중 메모리에 보관합니다. 화면 재생성/회전/복귀에는 유지하지만 강제 종료 후 복원하지 않습니다. 로컬 파일 일괄 처리는 미포함입니다. 대기 링크가 남아 있는 동안 파일 분리를 시작하려면 대기열을 처리하거나 제거해야 합니다. iOS 26에서는 한 사용자 요청 배치를 하나의 BGContinuedProcessingTask로 이어가며, 시스템 중단/자원 회수에도 전체 완료되는 것은 보장하지 않습니다.

`prepare.py`는 macOS에서 Foundation 전용 Swift 대기열 검사를 컴파일/실행한 뒤 리소스를 준비합니다. 실기기에서 실제 링크 여러 개의 다운로드→분리→등록과 실패/중단·복귀를 별도로 확인해야 합니다.

## 기기별 보호 모드·이어하기·진단 (0.1.7)

물리 메모리 4GiB 이하는 보호 모드(추론 2스레드, CPU arena/메모리 패턴/spinning 비활성), 초과는 기존 속도 우선 설정입니다. 이 기준은 초기 보수적 분류이며 실기기 전반의 성능 보장은 아닙니다. 새 모델이나 패키지를 추가하지 않습니다. 현재 설치 가능한 최신 IPA와 소스 상태는 구분합니다.

예상치 못한 중단 뒤 앱을 다시 열어 같은 파일/유튜브 링크를 선택하면 완료한 청크부터 재개합니다. 입력 준비·디코딩·내용 해시는 다시 수행하고, 이전 청크 하나를 재계산해 중첩을 복구합니다. 첫 청크 완료 전에는 처음부터 처리합니다. 자동 실행·강제 종료 후 대기열 복원은 없습니다.

`.resume`에는 가장 최근 한 곡의 완료 PCM만 보관합니다. 입력 PCM과 모델 메타데이터 SHA-256이 다르면 이전 자료를 교체합니다. 정상 라이브러리 등록 후 삭제하며 이어하기 캐시는 백업에서 제외합니다. 보존 PCM은 분당 약 40.4MiB로 설치 용량과 별도인 임시 저장 공간입니다. 원곡을 지웠거나 변경했다면 동일 작업을 재개할 수 없습니다. 완성 곡은 이어하기 정리 대상이 아닙니다.

진단은 파일 앱 `나의 iPad/iPhone → BandMixer Mk2 → Diagnostics`의 `last-job.json`, `previous-job.json`으로 보관합니다. 각 최근 32개 표본만 저장하며, 메모리는 5초/단계별 관측치입니다. `running`으로 끝난 파일만으로 종료 원인을 확정하지 않고 같은 시각의 .ips와 대조합니다. 메모리 경고를 받으면 현재 작업과 대기열을 멈추지만 시스템 종료 방지는 보장하지 않습니다.

Windows 호스트 비교: `.venv/Scripts/python.exe ios/scripts/check_inference_memory.py`. 기존 `android/tools/ort117`이 있으면 pinned 1.17.1을 사용합니다. 네이티브 복구 검사는 ORT/FLAC에 링크한 `Tests/checkpoint_tests.cpp` 실행 파일을 준비한 뒤 `.venv/Scripts/python.exe ios/scripts/test_checkpoint.py <실행파일>`로 실행합니다. 모두 iOS 메모리/속도/강제 종료 검증과 구분합니다.

## 백그라운드 다운로드와 재시도 (0.1.8 소스)

0.1.8은 HTTP 전송을 iOS background URLSession으로 옮깁니다. 시스템의 연속 처리 작업이 만료되면 분리는 중단되지만 전송은 독립적으로 끝날 수 있습니다. 앱으로 돌아와 ‘다시 시도할 곡’의 재시도를 누르면 진행 중인 전송에 연결하거나 완료 캐시를 사용합니다. 재시도 과정에서 유튜브 주소를 다시 붙여넣을 필요가 없습니다. 앱 내 중단/실패 카드 닫기는 해당 전송도 취소합니다. Live Activity의 중단/시스템 만료는 같은 API 콜백이므로 구분해 확정하지 않습니다. 앱을 사용자가 강제 종료한 경우 iOS가 다운로드를 취소할 수 있습니다.

`youtube-queue.json`은 링크/상태/곡 ID만 저장합니다. 앱 재실행 때 진행 중이던 항목은 재시도 가능한 중단 상태, 대기는 일시 정지로 복원하며 자동 분리는 시작하지 않습니다. 완료 라이브러리 ID와 일치하는 항목은 다시 처리하지 않습니다. 새 작업부터 적용되며 기존 0.1.7에서 이미 잃어버린 링크는 복구할 수 없습니다.

정상 완료 곡/작업 창은 숨깁니다. 실패/중단 항목만 짧은 오류와 재시도/닫기 버튼으로 남기며 모두 닫으면 카드도 사라집니다. 원본 오류 종류와 코드는 Diagnostics에 보관합니다. 앱 전체의 백그라운드 CPU 처리 성공이나 네트워크가 끊기지 않음을 보장하지 않습니다.

## 0.1.12 통합 소스와 다음 빌드

0.1.12/13 소스는 메모리 보호·명시 취소 캐시 정리와 iOS 전용 표시·길게 누르기 억제 리소스를 포함합니다. 이번 통합 작업은 커밋·푸시까지만 수행하며 새 Actions·Archive·IPA는 다음 담당자가 만듭니다. 기존 0.1.11 IPA를 통합본으로 사용하지 않습니다.

실행 순서는 [BUILD_PIPELINES.md](../BUILD_PIPELINES.md)의 iOS 절차를 따릅니다. `node ios/scripts/test_presentation.cjs`는 정상 subtitle 숨김·준비/오류 표시 유지·텍스트 입력 외 선택 메뉴 억제를 검사하며 Actions에서도 실행합니다. 명시 취소는 현재 곡 파일을 정리하고 남은 대기 곡은 유지합니다. 메모리/시스템 중단은 재시도 자료를 보존합니다. iPhone/iPad의 실제 길게 누르기·붙여넣기·볼륨 드래그·스크롤 및 Air3 반복 분리·취소 후 공간 회수는 별도 검사입니다.
