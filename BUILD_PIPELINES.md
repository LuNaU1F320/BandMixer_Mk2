# 빌드와 설치 파일 전달 파이프라인

다른 AI·태스크가 같은 저장소에서 작업을 이어가기 위한 실행 절차다. 예시는 저장소 루트에서 시작한다. 플랫폼별 README와 실제 스크립트를 함께 확인하며 버전·서명·SDK를 문서의 과거 숫자에 맞춰 임의 변경하지 않는다.

## 공통 순서

1. `git status --short`, 해당 파일의 `git diff`, 적용되는 `AGENTS.md`를 확인한다. 사용자 요청이 소스 수정·푸시·빌드·배포 중 어디까지인지 확인하고 그 범위만 실행한다.
2. 포함할 변경을 검토하고 `AGENTS.md`의 패치 노트 작성 지침에 따라 해당 플랫폼의 `PATCH_NOTES.md`를 함께 갱신한다. 버전을 유지하면 미배포 항목에 기록하고, 버전/빌드를 올리면 일치하는 항목으로 옮긴다. 다른 태스크의 변경은 소유자/사용자의 포함 지시가 있을 때 검토해 통합한다. 설치 파일·SDK·개인 경로·서명 자료는 커밋하지 않는다.
3. 변경에 맞는 좁은 검사를 먼저 실행한다. 실패를 고치고 실제 명령과 결과를 남긴다. 네트워크 검사는 기본 실행과 구분한다.
4. 원격 빌드가 필요하면 승인된 파일만 커밋·푸시하고 대상 SHA를 고정한다. Actions의 `headSha`와 일치하는지 확인한다. 로컬의 미커밋 변경은 원격 빌드에 포함되지 않는다.
5. 아래 플랫폼 순서로 빌드한다. 실패·취소 실행을 성공으로 계산하지 않는다. 소스 수정 뒤 이전 실행의 산출물을 재사용하지 않는다.
6. 패키징 후 버전·파일 크기·SHA-256·동봉 리소스/모델·서명 상태를 검증한다. 이전 산출물은 보존하고 같은 버전 재빌드도 파일명이나 별도 폴더로 구분한다.
7. `VALIDATION` 문서에 소스 SHA, 실행 번호/옵션, 검사 결과, 산출물 절대 경로와 해시, 미검증 사항을 기록한다. 문서 기록만 추가한 커밋은 바이너리의 소스 SHA와 구분한다.

푸시까지만 요청받은 작업은 4번의 푸시에서 종료한다. 다음 담당자에게 커밋 SHA, 포함/제외 파일, 필요한 빌드 옵션과 검증 명령을 전달한다. 아래 명령을 이어서 자동 실행하지 않는다.

| 플랫폼 | 빌드 환경 | 버전 원본 | 설치 파일 |
|---|---|---|---|
| PC | Windows x64, Node 22.12+, Rust MSVC, VS C++/Windows SDK, Python 3.12 | `pc/package.json`, `pc/src-tauri/tauri.conf.json`, Cargo manifest/lock | `pc/Build/BandMixer Mk2_<version>_x64-setup.exe` |
| Android | JDK 17+, Android SDK 34, 저장소의 Gradle Wrapper | `android/app/build.gradle.kts` versionName/versionCode | `android/app/build/outputs/apk/debug/app-debug.apk` |
| iOS | macOS/Xcode, 기본 Actions는 macos-15·Xcode 26.2 | `ios/project.yml` MARKETING_VERSION/CURRENT_PROJECT_VERSION | Archive → `ios/scripts/package-unsigned.py` → 별도 이름의 IPA |

`.tools/`, `.venv/`, SDK/런타임 및 산출물은 로컬 전용이다. 기존 경로를 확인해 사용하고 새 환경에서는 해당 README의 준비 절차를 따른다. 개발자 도구가 없으면 누락을 보고하며 다른 플랫폼 검사로 대체 통과 처리하지 않는다.

## iOS: 소스 확인 → macOS 검사 → Archive → IPA → 무결성

### 푸시 전 검사와 버전

`ios/project.yml`의 두 버전과 `ios/PATCH_NOTES.md`의 `## 버전 (빌드) — ` 항목이 정확히 하나 일치해야 한다. 미배포 변경을 현재 빌드 항목으로 옮기되 빌드 성공이나 실기기 해결을 미리 적지 않는다.

```powershell
node ios/scripts/test_bridge.cjs
node ios/scripts/test_presentation.cjs
node android/tools/test-web.cjs
node --check ios/Resources/Presentation.js
node --check ios/preview/preview.js
.venv/Scripts/python.exe -B ios/scripts/prepare.py
git diff --check
```

`prepare.py`는 모델 크기/SHA와 패치 노트를 검사하고 공유 웹에 iOS 전용 CSS·표시 JS를 연결해 `ios/build/resources`에 준비한다. macOS에서는 Foundation 대기열 CLI 검사도 컴파일/실행한다. Windows의 준비 성공은 Swift 컴파일이나 Apple AAC·실기기 검사 성공이 아니다.

기존 Actions의 `test_bridge.cjs` 진입점은 `test_presentation.cjs`도 호출한다. 화면 검사만 독립 실행할 수도 있다. 워크플로 YAML을 수정할 경우 GitHub 인증에 workflow 쓰기 권한이 필요할 수 있으며, 권한 때문에 push가 거절되면 소스가 원격에 반영됐다고 보고하지 않는다.

### 원격 검사와 기기용 Archive

워크플로 원본은 [`.github/workflows/ios.yml`](.github/workflows/ios.yml)이다. 승인받은 소스만 푸시한 뒤 실행한다. 아래 예시는 테스트를 포함하고 TestFlight 업로드와 유튜브 실네트워크 검사를 생략한다.

```powershell
$sourceCommit = git rev-parse HEAD
gh workflow run ios.yml --ref main -f build_only=false -f upload_testflight=false -f youtube_smoke=false
gh run list --workflow ios.yml --limit 5 --json databaseId,headSha,status,conclusion,url
```

출력에서 `$sourceCommit`과 `headSha`가 일치하는 실행을 골라 `$runId`에 실제 숫자를 넣는다. 여러 태스크가 같은 브랜치를 쓰면 최신 실행을 이름만 보고 선택하지 않는다. 실행 중 추가 push는 이미 시작한 빌드 내용을 바꾸지 않는다.

```powershell
$runId = 123456789 # 위 출력의 실제 실행 ID로 교체
gh run view $runId --json headSha,status,conclusion,jobs
gh run view $runId --log > "ios/build/actions-$runId.log"
```

로그 다운로드는 실행 완료 후 한다. 성공 실행에서 iOS18/iOS26 각각의 실행·통과·생략·실패 수와 `ARCHIVE SUCCEEDED`를 확인한다. `build_only=true`는 시뮬레이터를 생략하는 설치 전용 옵션이므로 명시적으로 선택한 경우에만 사용하고 생략 사실을 기록한다. `youtube_smoke=false`의 네트워크 생략을 실패나 성공으로 바꾸어 보고하지 않는다.

실제 단계는 모델/웹/고정 의존성 준비 → libFLAC/XcodeGen → 고정 Bundler/CocoaPods → JS/브리지/네이티브 DSP → iOS18·26 XCTest → 기기용 Release Archive다. 세부 명령·SDK 경로의 원본은 워크플로이며 수동 macOS 명령은 `ios/README.md`에 있다. Windows에서 Xcode를 대신 실행했다고 보고하지 않는다.

### Archive 다운로드와 IPA 포장

성공 결과의 실제 artifact 이름을 조회한다. 이름은 `ios-build-<run_number>-<attempt>`이며 실행 ID와 숫자가 다르다. artifact는 현재 3일 보관하므로 만료 전에 회수한다.

```powershell
gh api "repos/LuNaU1F320/BandMixer_Mk2/actions/runs/$runId/artifacts" --jq '.artifacts[] | {name,size_in_bytes}'
$artifactName = 'ios-build-N-1' # 실제 이름으로 교체
$artifactDirectory = "ios/build/github-$runId"
gh run download $runId --name $artifactName --dir $artifactDirectory
```

다음 포장 **전에** 소스 SHA·실행 성공·검사 범위·artifact를 재확인한다. 새 버전이나 같은 버전의 새 리비전은 새 출력 이름을 사용한다.

```powershell
$ipaPath = 'ios/build/free-device-test/BandMixer-<version>-<revision>-test-unsigned.ipa' # 실제 값으로 교체
.venv/Scripts/python.exe -B ios/scripts/package-unsigned.py "$artifactDirectory/build/BandMixer-unsigned.xcarchive" $ipaPath
Get-FileHash -Algorithm SHA256 -LiteralPath $ipaPath
Get-Item -LiteralPath $ipaPath | Select-Object FullName,Length
```

포장 도구는 기존 IPA·동명 노트를 덮어쓰지 않는다. 원본 Archive를 수정하지 않으며 기기용 iPhoneOS, ZIP CRC, 모델 SHA, 실행 권한을 검사하고 동봉 패치 노트를 같은 이름의 `.md`로 내보낸다. 실패 시 부분 산출물을 전달하지 말고 실패 파일의 경로를 기록한 뒤 새 출력 이름으로 다시 시도한다.

별도 ZIP/plist 검사로 `Info.plist`의 버전/빌드·최소 OS·iPhoneOS·기기군을 확인한다. `web/app.js`, `app.css`, `index.html`, `ios-layout.css`, `ios-presentation.js`, 루트 `Bridge.js`, 동봉 노트가 **빌드 SHA의 소스**와 일치하는지 비교한다. 공유 웹의 local-library URL은 `bandmixer://app/library/`로 바뀌고 HTML에는 iOS CSS/JS가 추가되므로 `prepare.py`의 변환과 CRLF/LF를 반영한다. 현재 작업 트리의 다른 미커밋 리소스와 비교하지 않는다. 모델은 메타데이터의 해시로 확인한다.

전달 시 절대 IPA 경로·표시 버전/빌드·소스 SHA·실행 링크·크기/해시·서명 없는 개인 테스트 파일임을 함께 적는다. iLoader에서 같은 계정으로 재서명·덮어 설치한다. 무료 계정/로그인은 사용자가 직접 처리한다. 실제 저메모리 기기 분리, 취소 후 공간 회수, 남은 대기열, 길게 누르기·붙여넣기·볼륨 드래그·회전·청취는 실기기 확인으로 남긴다. TestFlight는 별도 요청과 `ios/README.md`의 서명 설정이 필요하다.

## PC: 런타임 동기화 → 검사 → 오프라인 NSIS → 설치 확인

명령은 `pc/`에서 실행한다. npm/Cargo 잠금 파일과 `separation/requirements.txt`를 사용한다. `scripts/dev.ps1`이 기존 `.tools/cargo`, `.tools/rustup`을 설정한다. FFmpeg와 네이티브 의존성이 없으면 `scripts/setup-native.ps1`로 준비한다. 기존 환경을 불필요하게 다시 다운로드하지 않는다.

```powershell
Set-Location pc
npm.cmd ci
..\.venv\Scripts\python.exe -m pip install -r separation\requirements.txt
# 최초 준비 또는 의존성이 없는 경우:
.\scripts\setup-native.ps1
..\.venv\Scripts\python.exe -B scripts\export-demucs-onnx.py
..\.venv\Scripts\python.exe -B scripts\verify-demucs-parity.py
..\.venv\Scripts\python.exe -B scripts\prepare-runtime.py
```

모델이 이미 검증돼 있고 재다운로드가 필요 없을 때만 `prepare-runtime.py --skip-model-download`를 사용한다. 새 PC 번들은 `src/separation.rs`의 네이티브 작업 경로를 사용한다. `pc/separation/worker.py`는 이전 PyTorch 기준 검증용이며 새 번들에 복사하지 않는다. 원본 가중치 확보·변환·해시 고정 절차는 `pc/README.md`를 따른다. 버전은 package.json·Tauri·Cargo manifest/lock을 확인하고 해당 리비전에 패치 노트 검사가 있으면 먼저 통과시킨다.

```powershell
npm.cmd run build
.\scripts\dev.ps1 -Check
..\.venv\Scripts\python.exe -B -m unittest discover -s tests -p test_worker.py
```

재생/인코딩을 바꾼 경우 `scripts/test-native.py`, 분리를 바꾼 경우 `scripts/test-separation.py`를 추가 실행한다. 네이티브 검사는 debug Cargo 산출물 `playback.lib`/SoundTouch와 스크립트가 참조하는 VS 도구가 필요하다. 경로가 없으면 `scripts/test-native.py`의 도구 경로와 설치 환경을 먼저 확인한다. 앱 통합 검사 스크립트는 별도 테스트 데이터 디렉터리와 CDP 앱 실행을 요구하므로 평소 사용자 라이브러리를 대상으로 실행하지 않는다.

```powershell
# 설치 파일 생성 (고정 네이티브 자원과 check-release.py 검사):
.\scripts\dev.ps1 -Package
# 패키징 자원 독립 재확인:
..\.venv\Scripts\python.exe -B scripts\check-release.py
```

`package-offline.py` → 고정 ONNX/ORT/다운로드 도구 해시·자원/라이선스 검사 → Tauri `tauri.offline.conf.json` 빌드 → NSIS EXE → `pc/Build/` 복사 및 `.exe.sha256` 생성 순서다. `npm run build`만으로 설치 EXE가 생기는 것은 아니다. 생성 원본은 `src-tauri/target/release/bundle/nsis/`다. 새 패키징은 `Build/BandMixer Mk2_<version>_x64-setup-native-<시각>.exe`로 저장해 기존 Build 설치 파일을 보존한다. Tauri 원본 경로의 이전 산출물도 필요하면 별도로 보존한다.

```powershell
$pcVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installerPath = "Build/BandMixer Mk2_${pcVersion}_x64-setup.exe"
Get-Item -LiteralPath $installerPath | Select-Object FullName,Length
Get-FileHash -Algorithm SHA256 -LiteralPath $installerPath
Get-Content -LiteralPath "$installerPath.sha256"
```

새 산출물의 실제 경로로 위 변수를 바꿔 해시와 동봉 실행 파일·ONNX·ORT DLL 일치를 확인한다. 일반 Python·PyTorch·.th가 NSIS 자원 목록에 없는지 검사한다. 설치본 실행·기존 라이브러리 보존·신규 MP3 생성과 재생·탐색/반복/속도·취소 정리·오프라인 설치는 실제 설치본으로 별도 확인한다. 단위 검사 통과를 설치본 청취나 음악 품질 검증으로 보고하지 않는다. 결과는 `pc/VALIDATION.md`에 남긴다.

## Android: 문서/모델 검사 → JVM/lint → APK → 실기기

현재 사용자 요청이 Android 빌드 보류이면 이 절차를 실행하지 않는다. iOS의 공유 웹 검사 `node android/tools/test-web.cjs`는 APK 빌드가 아니다. 현재 Android 저장은 FLAC이며 iOS AAC 변경이 자동으로 적용된 것으로 보고하지 않는다.

명령은 `android/`에서 실행한다. JDK와 SDK 경로는 해당 환경의 `JAVA_HOME`, `ANDROID_HOME` 또는 로컬 `local.properties`를 확인하고 비밀/개인 경로를 커밋하지 않는다. Gradle Wrapper는8.4, compileSdk는34이며 원본 설정을 확인한다.

```powershell
Set-Location android
java -version
.\gradlew.bat --version
node tools/test-web.cjs
.\gradlew.bat testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest
```

`preBuild`는 모델 메타데이터/크기/SHA를 검사한다. 해당 리비전에 `:app:verifyPatchNotes`가 추가돼 있으면 versionName/versionCode에 맞는 노트도 검사한다. 패치 노트만 확인할 때는 그 태스크를 독립 실행하며 APK 생성 성공으로 보고하지 않는다. 기본 단위 검사에서 유튜브 실네트워크는 생략한다. 필요한 경우에만 `BANDMIXER_YOUTUBE_SMOKE=1`을 설정하고 README의 별도 명령을 실행한 뒤 환경 변수를 복구한다.

산출물은 debug APK `app/build/outputs/apk/debug/app-debug.apk`, 계측 APK `app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk`다. 호스트 결과는 `app/build/test-results/testDebugUnitTest/`, lint는 `app/build/reports/`에 남는다. 배포용 파일명은 versionName/versionCode/모델을 읽어 구분하고 기존 APK는 보존한다.

```powershell
Get-Item app/build/outputs/apk/debug/app-debug.apk | Select-Object FullName,Length
Get-FileHash app/build/outputs/apk/debug/app-debug.apk -Algorithm SHA256
..\.tools\android-sdk\platform-tools\adb.exe devices -l
# 승인된 테스트 기기가 있을 때:
.\gradlew.bat connectedDebugAndroidTest
```

SDK의 `apkanalyzer manifest version-name`, `version-code` 및 APK 내부 `assets/models/model.json`/모델 해시로 버전과 리소스를 확인한다. 연결 기기·ADB 설치 경로는 환경에 맞춰 확인한다. 기존 라이브러리 보존을 위해 업데이트 설치하며 앱 삭제나 데이터 초기화로 검사를 대신하지 않는다. Debug APK의 기존 서명과 설치 앱 서명이 다르면 설치를 강행하지 않고 원인을 보고한다. release 서명·AAB·스토어 업로드는 별도 요청/설정이며 debug 성공과 구분한다. 결과는 버전에 맞는 `android/VALIDATION_*.md`에 남긴다.

## 다음 담당자에게 전달할 기록

```text
플랫폼 / 요청된 실행 범위:
소스 커밋 SHA / 포함 변경 / 제외한 미완료 변경:
버전 / 빌드 번호:
실행한 검사와 결과 / 생략한 검사와 이유:
빌드 환경 / 명령 또는 Actions 실행 ID·옵션:
설치 파일 절대 경로 / bytes / SHA-256 / 서명 상태:
동봉 worker·웹·노트·모델 확인:
직접 확인하지 못한 실기기 동작:
다음 담당자가 실행할 첫 명령:
```
