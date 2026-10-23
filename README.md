# BandMixer Mk2

플랫폼별 소스와 로컬 개발 환경을 분리한 저장소입니다.

| 폴더 | 내용 | 상태 |
|---|---|---|
| [pc/](pc/README.md) | Windows: Tauri·TypeScript·Rust·C++·Python | 기존 구현 |
| [android/](android/README.md) | Android: Kotlin·WebView·SCNet ONNX | 기존 구현 |
| [ios/](ios/README.md) | iPhone·iPad 공용 Swift·WebView·SCNet 앱 | 소스·설치 파일별 검증 범위는 iOS README/VALIDATION 참고 |

`.tools/`와 `.venv/`는 이 PC에서 공유하는 SDK·Rust·Python 개발 환경입니다. 경로가 고정된 가상환경을 보존하기 위해 루트에 유지하며 GitHub에 올리지 않습니다.

## 실행·빌드 위치

다른 AI·태스크가 빌드를 이어받을 때는 [BUILD_PIPELINES.md](BUILD_PIPELINES.md)를 먼저 읽습니다. PC 설치 EXE, Android APK, iOS Archive→IPA의 명령·산출물·검증·인계 순서가 있습니다. 사용자 요청이 커밋·푸시까지라면 빌드는 다음 담당자가 실행합니다.

- PC 개발·빌드는 `pc/`에서 실행합니다. 루트의 `실행_BandMixer.bat`와 `launch.ps1`은 `pc/launch.ps1`로 연결됩니다. 설치 파일은 로컬 `pc/Build/`에 보존합니다.
- Android 개발·빌드는 기존 `android/`에서 실행합니다. 기존 APK와 Android SDK 설정은 로컬에 보존합니다.
- iOS 빌드와 테스트는 `.github/workflows/ios.yml`을 수동 실행합니다. 서명 없는 빌드부터 확인한 뒤 Apple 서명 설정을 추가해 TestFlight 업로드를 실행합니다. 준비 절차와 미검증 항목은 `ios/README.md`에 있습니다.

## GitHub 저장소

이 작업 폴더 자체를 GitHub 저장소로 사용합니다. 별도 업로드용 사본은 사용하지 않습니다. `pc/`, `android/`, `ios/`의 소스와 필요한 모델·테스트 자료를 함께 추적합니다.

설치 파일·빌드 산출물·SDK·가상환경·서명 자료는 `.gitignore`로 제외합니다. 이전 최초 커밋에 포함됐던 산출물도 Git 추적과 업로드할 `main` 이력에서 제외하며, 실제 로컬 파일은 보존합니다.

GitHub Desktop에서도 이 작업 폴더를 그대로 열어 커밋하고 push하면 됩니다. 원격 저장소에는 `main`을 업로드합니다. 정리 전 커밋은 로컬 복구용 참조 `refs/local-backups/before-source-cleanup`에만 보존하며, 이 참조를 원격으로 push하지 않습니다.

## 포함·제외 기준

- 포함: 플랫폼별 소스, 잠금 파일, Gradle Wrapper, 문서·라이선스, 현재 Android SCNet 모델과 테스트 기준 데이터.
- 제외: 설치 EXE·APK·IPA, 빌드·테스트 산출물, SDK·가상환경·다운로드 의존성, 구형 비교 모델, 절대 경로 설정·서명 자료.
- 현재 Android SCNet 모델은 약 52 MB의 필수 빌드 입력이므로 포함합니다. 모델을 제거하면 Android 모델 검증과 오프라인 분리가 동작하지 않습니다.
- 과거 검증 문서의 예전 경로·명령은 당시 기록입니다. 현재 실행 위치와 명령은 플랫폼별 README를 따릅니다.
