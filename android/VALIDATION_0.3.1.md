# Android 0.3.1 검증 기록

검사일: 2026-10-18 (Asia/Seoul)

## 변경된 동작

- UUID 임시 파일명 대신 SAF 표시 이름을 제목으로 전달합니다.
- 라이브러리 콜백은 `onLibraryViewUpdate`, 이미지 경로는 `/local-library/`로 통일했습니다.
- 서비스가 네 파일의 생성·검증·원자적 라이브러리 저장을 완료하고 UI에 알립니다. Activity 재연결 시 현재 작업과 저장 결과를 다시 읽습니다.
- 실제 모델로 청크 추론하며 모델 미포함 시 원곡 볼륨만 바꾸던 폴백을 제거했습니다.
- WAV 읽기 및 MediaCodec 디코더의 출력 EOS·PCM 형식·채널·샘플레이트를 처리합니다.
- 선택 곡은 백그라운드에서 디스크 PCM으로 준비합니다. 재생은 공통 위치와 제한된 믹싱 버퍼를 사용합니다.
- 새 결과를 FLAC으로 저장하며 기존 WAV 선택 변환은 PCM 일치와 메타데이터 저장 성공 후 원본을 삭제합니다.
- 유튜브 추출기를 v0.26.5로 교체하고 직접 HTTP 오디오 스트림만 선택합니다. 오류는 화면에 유지합니다.

## 주요 변경 파일

- `app/src/main/java/app/bandmixer/mk2/MainActivity.kt`
- `app/src/main/java/app/bandmixer/mk2/library/{TrackManager,Models}.kt`
- `app/src/main/java/app/bandmixer/mk2/audio/{AudioPcm,FlacEncoder,PcmMath,MultiTrackPlayer}.kt`
- `app/src/main/java/app/bandmixer/mk2/separation/{SeparationService,OnDeviceSeparator,LibraryFlacConversion,YouTubeDownloader}.kt`
- `app/src/main/assets/web/{index.html,app.js}`
- `app/src/main/assets/models/`, `app/build.gradle.kts`
- `app/src/test/`, `app/src/androidTest/`, `tools/`

기존 Kotlin 소스와 app.js·Gradle 파일은 `repair-baseline/`에 보관했습니다. 작업 디렉터리는 Git 저장소가 아니며 커밋은 생성하지 않았습니다. Windows 소스는 변경하지 않았습니다.

## 직접 검증한 사항

### 빌드 및 정적·자동 검사

실행 명령(작업 경로: `F:/workspace/BandMixer_Mk2`, JDK 18.0.2.1):

```powershell
.tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
node android/tools/test-web.cjs
```

- 최종 Gradle 결과: BUILD SUCCESSFUL.
- JVM 단위 검사 4개 통과: 표시 제목, 모델 파트 순서 및 마지막 청크 인덱스, PCM16 전 범위 왕복, 유튜브 URL 파싱.
- 기본 빌드에서는 네트워크 검사 1개를 의도적으로 건너뜁니다. 네트워크 검사는 아래 별도 실행에서 통과했습니다.
- Lint: 0 errors, 9 warnings. 기존 아이콘·배경 및 의존성 버전 관련 경고입니다.
- Web 콜백 회귀 검사 통과: 제목·목록·커버·재생 준비 상태·오류 표시·작업 중 제어·FLAC 브리지. DOM 모형 검사이며 실제 WebView 렌더링 증거는 아닙니다.
- Android 계측 테스트 APK 빌드 성공. **계측 테스트 자체는 아직 기기에서 실행하지 않았습니다.**

### 실제 유튜브 네트워크 검사

```powershell
$env:BANDMIXER_YOUTUBE_SMOKE = '1'
.tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest --tests app.bandmixer.mk2.YouTubeNetworkTest
```

- `https://www.youtube.com/watch?v=jNQXAC9IVRw`의 정보 추출과 오디오 다운로드 성공.
- 결과: `Me at the zoo`, 252,182 bytes.
- `ffprobe -v error -show_entries stream=codec_name,sample_rate,channels -show_entries format=duration -of json android/app/build/youtube-smoke/source_audio.download` 확인: Opus, 48,000Hz, 2채널, 19.021초.
- 커버 다운로드를 추가한 이후에도 네트워크 검사 성공을 확인했습니다.
- 이 결과는 PC JVM의 네트워크 검사이며 휴대폰의 다운로드→분리→청취 성공을 뜻하지 않습니다.

### 모델 검사

```powershell
.venv/Scripts/python.exe android/tools/check-model.py
```

- 실제 모델 SHA-256 및 입출력 규격 확인.
- PC ONNX Runtime 1.30.0에서 실제 추론 성공. 무음 입력 출력은 유한값이며 모두 0입니다.
- 8.1초(357,210 프레임) 합성 입력을 두 청크로 처리한 제한 버퍼 알고리즘의 Python 포트를 원본 참조 구현과 비교했습니다.
- 파트별 최대 절대 오차: vocals 5.93e-8, drums 8.31e-8, bass 7.69e-8, other 4.47e-7. 의도적으로 보존한 첫 샘플은 비교에서 제외했습니다.
- 실제 다운로드한 음원의 8.1초 구간에서도 같은 비교를 수행해 최대 오차 5.52e-7 이하를 확인했습니다.
- `model-verification.json`은 재현 가능한 합성 입력 검사 결과입니다.
- 별도 생성 음원으로 Android 계측 검사용 참조 PCM을 저장했습니다. Android ONNX Runtime 1.17.1의 실행 결과와 비교하는 테스트는 준비했지만 실행하지 않았습니다.

### 배포 APK

- 파일: `BandMixer_Mk2_Mobile_0.3.1.apk`
- 크기: 210,879,536 bytes (약 211MB). 실제 모델을 포함하므로 구버전 APK보다 큽니다.
- SHA-256: `c3547cf4464c515f9d47fa0a07a2d575548e8f9914f302571ab99370dd5bea43`
- 패키지: `app.bandmixer.mk2`, versionCode 2, versionName `0.3.1-android`, minSdk 26, targetSdk 34.
- ZIP 내부의 모델 해시·웹 변경 내용·arm64-v8a 및 x86_64 ONNX 라이브러리 포함을 검사했습니다.
- `apksigner verify --verbose --print-certs` 통과: APK Signature Scheme v2.
- 기존 `BandMixer_Mk2_Mobile.apk`와 서명 인증서 SHA-256이 같습니다. 업데이트 설치의 서명·버전 조건을 확인했으며 실제 설치는 미실행입니다.
- 기존 APK는 덮어쓰지 않고 보존했습니다.

## 검증하지 못한 사항과 이유

ADB 서버는 정상 시작했지만 `adb devices -l`에 연결 기기가 없습니다.

- Android MediaCodec의 WAV/압축 오디오 처리 및 FLAC 인코딩·재디코딩의 실제 왕복 일치.
- 실제 Android 모델 실행, 파트별 청취 품질, 긴 곡 메모리·발열·성능.
- AudioTrack 재생·탐색·배속·반복·뮤트·빠른 곡 변경의 실제 청취.
- 휴대폰에서 일반·단축·Shorts 다운로드부터 분리·재생까지의 전체 경로.
- 화면 종료·재연결 및 작업 취소 중 결과 보존의 기기 동작.

## 사용자에게 필요한 조치

- 새 버전 APK를 기존 앱 위에 업데이트 설치합니다. 기존 곡을 보존하려면 앱을 삭제하지 않습니다.
- USB 디버깅이 허용된 Android 기기를 연결하면 `android/README.md`의 `connectedDebugAndroidTest`와 수동 확인 항목을 실행할 수 있습니다.
- 구버전의 가짜 분리 파일은 FLAC 변환만으로 악기별 결과가 되지 않습니다. 원곡을 다시 분리해야 합니다.
- 이미 UUID가 저장된 제목은 제목 편집으로 수정합니다. 원래 이름을 잃은 데이터는 자동 복원할 수 없습니다.
