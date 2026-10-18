# Android 0.3.9.1 SCNet — versionCode 12

## 변경된 동작

- 기본 분리 모델을 HTDemucs에서 SCNet 기본형으로 교체했습니다. 4파트·44.1kHz 스테레오·16bit FLAC과 오프라인 처리는 유지합니다. 기존 저장 곡은 재분리하거나 삭제하지 않습니다.
- 표시 버전은 요청대로 0.3.9.1-android를 유지하고 내부 코드는 11→12로 올렸습니다. 새 APK 파일명은 BandMixer_Mk2_Mobile_0.3.9.1_SCNet.apk이며 이전 동명 버전의 APK와 검증 기록을 보존합니다.
- 7.8초 청크의 중첩을 25%→10%로 줄였습니다. 긴 곡에서 청크 수가 약 17% 감소하는 설정이지만 청크 경계 품질은 실기기 청취가 필요합니다. 출력 프레임 수와 무음 길이는 유지합니다.
- SCNet의 공식 규칙인 4096-point 직사각 창·1024 hop·정규화 STFT·반사 패딩·1108-frame 우측 패딩·스펙트럼 평균/표준편차 정규화·역변환을 앱에 구현했습니다. FFT 표·작업 배열·ONNX 입출력 direct 버퍼와 텐서를 곡 단위로 재사용합니다.
- 완전히 무음인 청크는 공식 역변환 결과가 0이므로 추론과 역 FFT를 생략하고 같은 길이의 0 PCM을 기록합니다. 작은 소리 판정 임계값을 도입하거나 무음을 잘라내지 않습니다.
- 새 모델 복사를 검증한 뒤 앱 내부 models/htdemucs_fp16weights.onnx 캐시만 정리합니다. 원곡·라이브러리 파일은 정리 대상이 아닙니다. 개발 PC의 구형 모델·기준 PCM도 tools/model-archive에 보관합니다.
- 다운로드 이어받기, 손잡이 볼륨 0~100%, A/B 반복, 알림에서 기존 화면 재사용을 유지합니다. 완료 패널의 SCNet 표시와 performance.json의 model/buildCode/overlap으로 새 빌드를 구분합니다.

## 모델 출처·호환성

- 원본 SCNet: starrytong/SCNet, revision 5d95bf96b19c3eede63248d171efeca8e3abb948.
- 배포 ONNX: demixr/scnet-executorch v0.1.2, revision fae523107add29547b68be1730951524bdad6a2b.
- 원 배포 파일 SHA-256: f2c050b7264d2b2401497beb712c26a50e6162dfb951041060f23f84929d600e.
- APK 파일: scnet_cpu.onnx, 52,271,228 bytes, SHA-256 a95d3f72d4744ec09144372ac916171adb27120665e0228ef3f3b85daf87e706.
- 호환성을 위해 ONNX IR 버전 메타데이터 10만 9로 낮췄습니다. 그래프와 텐서 가중치의 직렬화 바이트가 원 배포본과 동일함을 확인했습니다. 앱과 같은 ONNX Runtime 1.17.1 CPU에서 실제 모델 로드·추론을 확인했습니다.
- 입력 mix_spec [1,4,2049,338], 출력 stems_spec [1,4,4,2049,338]. 출력 순서 drums/bass/other/vocals를 기존 믹서 순서로 매핑합니다.
- CPU 4스레드를 사용합니다. XNNPACK/NPU/양자화 가중치나 새 런타임 의존성은 추가하지 않았습니다.
- MIT 라이선스와 공식 저자의 가중치 재배포 확인을 보존합니다. 출처와 변환 정보는 assets/models/model.json에 있습니다.

공식 근거:

- https://github.com/starrytong/SCNet
- https://github.com/starrytong/SCNet/issues/35
- https://github.com/demixr/scnet-executorch/releases/tag/v0.1.2
- https://github.com/starrytong/SCNet/blob/5d95bf96b19c3eede63248d171efeca8e3abb948/scnet/SCNet.py

## 직접 측정한 호스트 속도

Windows 호스트, ONNX Runtime 1.17.1, CPU 4스레드, 같은 7.8초 입력 크기로 비교했습니다. 입력은 테스트용 1초 합성 음원을 나머지 무음으로 패딩한 것이며 일반 곡 청취나 Android 성능 증거는 아닙니다.

| 처리 | 최초 비교 실행 | 이후 2회 |
|---|---:|---:|
| 기존 HTDemucs 추론 | 2.579초 | 2.382초 / 2.062초 |
| SCNet 추론 + PyTorch STFT/역변환 | 1.544초 | 1.277초 / 1.304초 |

후속 2회의 중앙값은 약 2.222초→1.291초, 약 1.72배 속도(처리 시간 약 42% 감소)였습니다. 이 수치에는 앱의 Kotlin FFT·디스크 I/O·FLAC·다운로드·10% 중첩에 따른 전체 곡 청크 수 변화는 포함하지 않습니다. 따라서 휴대폰 전체 처리 시간이 이 비율로 줄었다고 주장하지 않습니다. 모델 교체로 결과의 특성도 바뀝니다.

## 주요 변경 파일

- assets/models/model.json 및 scnet_cpu.onnx, SCNet MIT 라이선스 2개. 구형 ONNX는 APK에서 제외했습니다.
- audio/ScnetSpectrum.kt: 재사용 FFT 및 공식 스펙트럼 계약.
- separation/OnDeviceSeparator.kt, audio/PcmMath.kt, separation/SeparationService.kt.
- app/build.gradle.kts: 내부 코드 12 및 메타데이터 기반 모델 크기·해시 검사.
- JVM ScnetSpectrumTest.kt와 기준 리소스, Android 계측 기준 PCM.
- tools/check-scnet.py, check-model.py 및 구형 참조 도구 경로, README.md.

## 직접 검증한 사항

```powershell
& .venv/Scripts/python.exe android/tools/check-scnet.py --write-fixtures
$env:JAVA_HOME='C:/Program Files/Java/jdk-18.0.2.1'
$env:BANDMIXER_YOUTUBE_SMOKE='1'
& .tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
node --check android/app/src/main/assets/web/app.js
node android/tools/test-web.cjs
& .tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.9.1_SCNet.apk
```

- 단위 테스트 25개 통과, 생략 없음. 공식 PyTorch 스펙트럼 선택 지점·평균·표준편차와 JVM 구현을 비교했고, 네 파트 역변환 전 샘플의 최대 허용 차이 2e-5 이내 검사를 통과했습니다. 무음의 길이와 이전 출력 미사용 검사도 통과했습니다.
- 기존 중첩 합성 바이트 일치·A/B 경계·FLAC 왕복·URL/연결 복구 검사 통과. 실제 공개 유튜브 영상 252,182바이트 다운로드 성공.
- 실제 SCNet 출력이 유한하고 네 파트가 서로 다른지 호스트에서 확인했습니다. Android 기준 PCM을 SCNet 결과로 생성했으나 Android 모델 추론/청취 검사는 실행하지 않았습니다.
- 웹 회귀·Lint·앱 및 계측 테스트 APK 빌드 통과. 기존 의존성·Overdraw·아이콘 경고 9건이며 오류는 없습니다.
- 최종 APK의 내부 코드 12, 표시 버전 0.3.9.1-android, singleTask 유지, SCNet 해시·라이선스 포함, 구형 모델 미포함, 웹 소스 일치 및 APK v2 서명을 확인했습니다. 서명 인증서는 이전 APK와 같습니다.

APK: BandMixer_Mk2_Mobile_0.3.9.1_SCNet.apk, 97,653,920 bytes (이전 210,993,298 bytes).

SHA-256: 7bb0eb77109c20f12dd2c90d53ed64559a4cbe56ab767ef2139c204c01033839

기록: scnet-host-validation.json, scnet-dsp-result.xml, youtube-network-result-0.3.9.1-SCNet.xml, build-verification-0.3.9.1-SCNet.log, apk-verification-0.3.9.1-SCNet.json, apk-manifest-0.3.9.1-SCNet.log, apk-signature-0.3.9.1-SCNet.log.

## 검증하지 못한 사항과 이유

연결 기기가 없어 실제 Android 설치·SCNet 모델 실행·청취·청크 경계 품질·처리 시간·발열·메모리·배터리를 검증하지 못했습니다. 실제 곡 데이터셋의 분리 품질 지표도 측정하지 않았습니다. 호스트와 JVM 결과를 Android 통합·성능 증거로 간주하지 않습니다.

## 사용자에게 필요한 조치

앱을 삭제하지 말고 이번 SCNet APK로 업데이트합니다. 같은 곡을 새로 분리해 완료 패널의 SCNet 처리 시간과 발열, 보컬·드럼·베이스·기타의 누출/음질 및 청크 경계 잡음을 확인합니다. 기존 곡은 유지되며 새 모델 비교에는 재분리가 필요합니다. 오류가 생기면 전체 문구와 기종을 전달합니다.
