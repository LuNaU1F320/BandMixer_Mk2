# Android 0.3.3 — 4096프레임 길이 손실 대응

## 관찰과 원인 범위

사용자 보고: 원본 13,147,776프레임, 재디코딩 결과 13,143,680프레임, 베이스 파트 차이 -4,096프레임. 44.1kHz에서 약 0.093초이며 FLAC 4096샘플 블록 하나에 해당하는 길이입니다.

이 수치는 길이 불일치를 확정하지만 누락 위치나 기존 MediaCodec 인코더와 플랫폼 디코더 중 어느 쪽이 원인인지는 확정하지 않습니다. 실패한 FLAC 파일이나 실기기 로그를 확보하지 못했습니다. 0.3.2의 PCM 추출 경로 수정만으로는 해결되지 않았다는 사용자 보고를 반영했습니다.

## 변경된 동작

- FLAC 인코딩과 8/16/24bit FLAC의 검증·재생 준비를 기기 MediaCodec 대신 고정된 스트리밍 소프트웨어 코덱으로 처리합니다. 32bit FLAC은 기존 플랫폼 경로를 유지합니다.
- java-flac-encoder 0.3.7로 완전한 블록을 처리하고 남은 마지막 블록을 명시적으로 flush합니다. 인코딩한 총 프레임 수를 원본과 대조합니다.
- jFLAC 1.5.2로 실제 FLAC 프레임을 읽고 CRC 오류 수·헤더의 전체 샘플 수·실제 반환 수를 확인합니다.
- 기존 원본 PCM과 결과 PCM의 바이트 단위 일치 검증은 그대로 유지합니다. 길이를 자르거나 0으로 채워 맞추지 않습니다.
- 검증 실패 시 WAV를 보존합니다. 새 분리 결과와 기존 WAV 선택 변환 모두 같은 FLAC 경로를 사용합니다.
- 파일 전체 대신 블록 버퍼를 사용합니다. 라이브러리 원본 소스는 수정하지 않았고 출처·라이선스 고지를 APK assets/licenses에 포함했습니다.

## 주요 변경 파일

- `app/src/main/java/app/bandmixer/mk2/audio/FlacEncoder.kt`
- `app/src/main/java/app/bandmixer/mk2/audio/AudioPcm.kt`
- `app/src/test/java/app/bandmixer/mk2/FlacRoundTripTest.kt`
- `app/build.gradle.kts`: FLAC 의존성 고정, 런타임 JUnit 제외, versionCode 4 / 0.3.3-android
- `app/src/main/assets/licenses/`, `README.md`

## 직접 검증한 사항

### JVM에서 앱의 실제 FLAC 구현 실행

```powershell
# F:/workspace/BandMixer_Mk2; JDK 18.0.2.1
.tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest --tests app.bandmixer.mk2.FlacRoundTripTest --console=plain
```

- 1, 4095, 4096, 4097, 13,147,776프레임을 실제로 인코딩·디코딩하고 원본 PCM과 전체 바이트 일치를 확인했습니다.
- 보고된 길이는 52,591,104 PCM bytes입니다. 원본과 결과는 모두 13,147,776프레임이며 마지막 4096프레임과 잔여 블록을 포함해 일치했습니다.
- 마지막 프레임 일부를 잘라 손상시킨 FLAC은 검증이 거부되고 원본 PCM이 보존되는 것을 확인했습니다.
- 첫 검사에서 라이브러리의 단일 프레임·비활성 thread-manager·정확한 블록 배수 처리 문제가 발견되어 사용 방식을 교정했습니다. 마지막 수정 후 테스트 통과를 확인했습니다.

### 독립 디코더 교차 검사

생성한 다섯 FLAC을 FFmpeg로 각각 디코딩했습니다.

```powershell
.tools/ffmpeg/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe -nostdin -v error -y -i android/app/build/flac-regression/13147776.flac -f s16le -c:a pcm_s16le android/app/build/flac-regression/13147776-ffmpeg.pcm
```

다섯 사례 모두 원본과 FFmpeg 결과의 길이 및 SHA-256이 같습니다. 13,147,776프레임 사례의 양쪽 PCM SHA-256:

`61be6d8f128e55a43b1743ea87bd14b7857efde9015025827af990a142bd788c`

전체 결과: `flac-independent-verification.json`. 입력은 사용자 실제 베이스 파일이 아니라, 같은 길이의 생성 스테레오 PCM입니다.

### Android 빌드 및 패키지

```powershell
.tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
.tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.3.apk
```

- BUILD SUCCESSFUL. JVM 테스트 6개 통과, 별도 네트워크 검사 1개는 이번 작업에서 건너뜀.
- Lint: 0 errors, 9 warnings. 계측 테스트 APK 빌드 성공이며 기기 실행은 미실행입니다.
- APK 서명 검사 통과. 이전 APK와 같은 디버그 인증서로 업데이트 조건을 유지합니다.
- APK 내부 모델 해시와 FLAC 라이선스 고지 포함 확인.
- 배포 APK: `BandMixer_Mk2_Mobile_0.3.3.apk`, 210,972,929 bytes.
- APK SHA-256: `534d6ecd273540e3a13733295b1201f92ee55986802fbaed7f9ba6d16da462af`
- 로그: `flac-regression.log`, `build-verification-0.3.3.log`, `apk-signature-0.3.3.log`.

## 검증하지 못한 사항과 이유

연결 기기와 실제 실패 음원이 없어 해당 베이스 파일의 오류 재현과 휴대폰에서의 설치·재생·전체 분리 작업은 검증하지 못했습니다. 이번 JVM 검사는 APK와 같은 FLAC 구현을 실제 실행했지만 Android ART와 AudioTrack의 실기기 실행 증거는 아닙니다.

## 사용자에게 필요한 조치

0.3.3 APK를 기존 앱 위에 업데이트 설치한 뒤 같은 베이스 곡을 다시 FLAC으로 변환합니다. 기존 앱을 삭제하지 않습니다. 오류가 이어지면 전체 오류 문구와 기종·Android 버전을 전달합니다.
