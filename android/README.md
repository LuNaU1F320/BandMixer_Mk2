# BandMixer Mk2 Android 0.4.0 (versionCode 13)

기존 Kotlin·WebView·SCNet·AudioTrack 앱에 iOS 0.1.12의 기능을 통합한 개인 테스트 버전입니다. Android 8.0(API 26) 이상, compile/target SDK 34, 고정 의존성 버전을 유지합니다. PC와 iOS 네이티브 소스는 변경하지 않습니다.

## iOS에서 가져온 구현

| iOS 기준 | Android 적용 |
|---|---|
| `Resources/Layout.css`, `Presentation.js` | Android 전용 레이아웃/표시 리소스. 선택 후 라이브러리 유지, 좁은 화면 1열·넓은 가로 2열, 불필요한 설명 숨김, URL/곡명 편집 유지 |
| `CoverArtwork`, `WebController`, `prepareArtwork` | Android 이미지 선택·EXIF 방향 보정·긴 변 1024px 이하 JPEG 복사. 재시도 시 누락 커버만 재요청 |
| `YouTubeSeparationQueue`, `SeparationJobs` | 서비스 소유 순차 대기열, 실행 중 링크 추가, 실패 후 다음 곡 처리, 재시도·제거, 재실행 후 수동 재개 |
| `YouTubeSourceCache`, `BackgroundAudioDownloads` | NewPipeExtractor 유지. 서비스가 다운로드 소유, 완료 캐시 재사용, 검증 가능한 Range 자료는 중단 후 다음 요청에서도 재사용 |
| `SeparationResumeCache`, 체크포인트/중첩 복원 | Kotlin SCNet의 완료 PCM·블록 SHA·offset·중첩 상태를 저장하고 최근 중단 한 곡 이어하기 |
| `AudioFiles`, `SeparationWorker` | MediaCodec/MediaMuxer AAC-LC 128kbps 목표 M4A. 코덱별 실제 테스트 신호로 시작 지연 측정 후 원래 프레임 수로 복원 |
| `SeparationDiagnostics`, 보호 모드 | 4GiB 이하/Android 저메모리 기기의 2스레드·메모리 보호, 취소 정리, bounded 진단 기록 |
| `StemPlayer`, `AppModel` | AudioTrack 믹서의 서비스 소유, 잠금 재생, 오디오 포커스·출력 변경 시 정지, 실제 출력 위치 기반 표시 |

iOS의 Swift·WKWebView·AVAudioEngine·BGContinuedProcessingTask·background URLSession 코드를 Android에서 직접 실행하지 않습니다. Android 전용 표시 어댑터는 iOS에서 동작하지 않으며, 공유 HTML 변경은 iOS 브리지 회귀 검사도 수행합니다.

## 사용과 저장

- 파일 선택 또는 유튜브 링크에서 44.1kHz 스테레오 PCM16 → SCNet CPU → 보컬·드럼·베이스·나머지 네 M4A를 생성합니다. 중간 WAV·FLAC은 만들지 않습니다. 디코딩·이어하기·재생 준비용 임시 PCM은 사용합니다.
- 신규 곡에는 원래 PCM 프레임 수와 파트별 AAC 시작 지연/패딩을 저장합니다. 네 파트를 순차 디코딩해 길이를 확인한 다음 라이브러리에 원자적으로 등록합니다. 코덱 정렬 확인이나 저장 실패 시 미완성 곡을 등록하지 않습니다.
- 기존 FLAC·WAV 곡과 볼륨·뮤트·배속 설정을 유지합니다. 자동 변환은 하지 않습니다. 기존 WAV→FLAC 명시적 변환은 유지하며 AAC 곡에는 적용하지 않습니다.
- 커버를 누르면 사진을 선택할 수 있습니다. 원본 사진은 보존하며 취소·저장 실패 시 기존 커버를 유지합니다.
- 유튜브 링크를 한 줄에 하나씩 추가합니다. 한 곡씩 다운로드→분리→저장하며, 일반 실패는 목록에 남기고 다음 곡을 진행합니다. 완료 항목은 숨깁니다.
- 취소는 현재 곡을 중단하고 남은 링크를 대기로 유지합니다. 실패/중단 항목은 재시도·닫기가 가능하고, 대기 항목이 있으면 로컬 파일 분리를 시작할 수 없습니다.
- 재실행 시 완료 곡 ID를 대조해 중복 등록을 막고 실행 중이던 항목은 중단 상태로 복원합니다. 자동으로 분리를 시작하지 않습니다.
- 같은 음원을 재시도하면 입력/모델 해시와 완료 PCM 블록을 확인합니다. 유효한 중첩 상태가 있으면 그대로 이어가고, 중첩만 손상됐으면 이전 청크 하나를 재계산합니다. 입력·모델·완료 PCM 불일치는 새로 시작합니다.
- 사용자 취소·항목 삭제는 작업 종료 후 해당 작업의 다운로드·이어하기·미완성 출력을 정리합니다. 다른 대기 항목이 공유하는 다운로드와 완료 곡은 보존합니다. 시스템·메모리 중단은 재시도 자료를 보존합니다.
- 보호 모드에서는 분리 전 재생 준비 종료를 기다리고 분리 중 새 재생/디코딩을 차단합니다. 그 외 기기는 기존 4스레드 CPU 처리를 유지합니다. 기기 전반의 속도·메모리 개선을 실측했다고 주장하지 않습니다.

다운로드/분리는 `dataSync`, 재생은 별도 `mediaPlayback` 포그라운드 서비스에서 실행합니다. 화면 재생성과 작업 수명은 분리하지만 OS의 강제 종료·절전 정책을 우회하거나 백그라운드 무제한 실행을 보장하지 않습니다. 앱 강제 종료 후에는 재시도/재개를 직접 누릅니다.

## 모델과 진단

모델·라이선스 원본은 `app/src/main/assets/models/model.json`과 해당 폴더에 있습니다.

- SCNet: `scnet_cpu.onnx`, 52,271,228 bytes
- SHA-256: `a95d3f72d4744ec09144372ac916171adb27120665e0228ef3f3b85daf87e706`
- ONNX Runtime 1.17.1 CPU, 7.8초 청크, 10% 중첩. 모델 입출력 순서와 기존 Kotlin DSP는 유지합니다.
- `performance.json`: 곡별 처리 시간. 앱 전용 `Diagnostics/last-job.json`, `previous-job.json`: 최근 두 작업의 PSS 메모리·단계·진행 이후 시간·발열 상태(지원 OS)·중단 이벤트. 표본은 32개, 별도 이벤트는 16개로 제한합니다.
- Android PSS 관측값은 iOS footprint와 동일한 지표가 아니며 OS가 프로세스를 종료한 내부 원인을 확정하지 않습니다.

## 검사와 APK

저장소 루트의 [BUILD_PIPELINES.md](../BUILD_PIPELINES.md) Android 절차를 따릅니다. JDK 17+, SDK 34, Gradle 8.4가 필요합니다.

```powershell
node android/tools/test-web.cjs
node android/tools/test-presentation.cjs
node ios/scripts/test_bridge.cjs
cd android
.\gradlew.bat testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest
```

개발 환경에서 Wrapper 배포본을 받지 않고 기존 Gradle을 재사용하려면 저장소 루트에서 `.tools/gradle-8.4/bin/gradle.bat -p android ... --offline --console=plain`을 사용합니다. 개인 JDK/SDK 경로는 소스에 기록하지 않습니다.

계측 APK를 만드는 것과 계측 검사를 실행하는 것은 다릅니다. 승인된 테스트 기기/에뮬레이터를 연결한 뒤 `connectedDebugAndroidTest`를 실행합니다. 새 AAC 경계/임펄스 정렬, 실제 모델의 연속/이어하기 PCM 일치, 기존 FLAC/WAV 검사를 포함합니다. 계측 검사는 별도 임시 디렉터리를 사용하고 새 모델 이어하기 검사가 사용자 이어하기 캐시를 대체하지 않도록 격리했습니다.

유튜브 실네트워크 검사는 기본 생략합니다. 필요할 때만 `BANDMIXER_YOUTUBE_SMOKE=1`로 `YouTubeNetworkTest`를 별도 실행하고 환경 변수를 복구합니다. 호스트 모델 기준 도구는 `tools/check-scnet.py`이며 `--write-fixtures`를 명시하지 않으면 기준 데이터를 다시 만들지 않습니다.

현재 전달 파일·해시·검사 결과와 미검증 사항은 [VALIDATION_0.4.0.md](VALIDATION_0.4.0.md), 변경 이력은 [PATCH_NOTES.md](PATCH_NOTES.md)에 기록합니다. 이전 0.3.9.1 결과는 [VALIDATION_0.3.9.1_SCNET.md](VALIDATION_0.3.9.1_SCNET.md)에 보존합니다.

실기기에서는 앱을 삭제하지 않고 같은 서명의 APK로 업데이트한 뒤 기존 곡 보존, 신규 AAC 청취·4파트 정렬, 잠금 재생·전화·이어폰/USB 변경, 긴 곡/연속 대기열, 반복 취소 후 공간 회수, 강제 종료 후 수동 재시도를 확인합니다. 서명이 다르면 데이터 삭제로 우회하지 않습니다. Play Store/AAB·release 서명·SDK 상향은 이번 범위에 포함하지 않습니다.
