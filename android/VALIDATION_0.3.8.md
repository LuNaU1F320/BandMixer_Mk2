# Android 0.3.8 — 알림에서 기존 앱 화면으로 복귀

## 변경된 동작

- 기존 진행 알림은 MainActivity를 기본 standard 모드로 실행했습니다. 반복해서 누르면 새 Activity와 WebView·플레이어가 쌓일 수 있는 구조였습니다.
- MainActivity를 singleTask로 지정했습니다. 알림 Intent에 NEW_TASK | CLEAR_TOP | SINGLE_TOP을 적용하고 PendingIntent는 UPDATE_CURRENT | IMMUTABLE로 생성합니다. 이미 실행 중인 화면을 재사용하고, 앱 화면이 없을 때만 새로 엽니다.
- 화면 재사용 시 onCreate와 재생 엔진 초기화를 다시 실행하지 않습니다. 별도의 onNewIntent 처리로 라이브러리나 재생 상태를 초기화하지 않습니다.

## 백그라운드 처리 확인

- 다운로드 → 원곡 디코딩 → ONNX 분리 → FLAC 저장 → 라이브러리 등록은 같은 SeparationService의 Dispatchers.IO + SupervisorJob에서 실행합니다.
- ContextCompat.startForegroundService와 startForeground(dataSync)를 사용하고 진행 알림을 유지합니다. WAKE_LOCK 권한과 PARTIAL_WAKE_LOCK이 있습니다. 작업 시작 시 1시간 타임아웃으로 획득하고, 진행 통지 시 해제된 경우 다시 획득합니다.
- Activity.onStop/onPause에서 작업을 중단하지 않습니다. Activity.onDestroy는 연결을 해제하지만 서비스 작업 취소는 하지 않습니다. 결과 저장은 Activity에 의존하지 않습니다.
- 서비스에서 사용자 취소·오류·메모리 부족을 구분하고, 성공한 결과는 저장한 뒤 완료를 통지합니다. 분리 단계에서 네트워크를 사용하지 않습니다.
- 0.3.7의 복구 범위는 유튜브 정보 요청·음원 전송의 일시적인 연결 끊김/타임아웃/조기 EOF입니다. 분리 추론 실패·메모리 부족·OS 프로세스 종료 후 재개 기능은 없습니다. START_NOT_STICKY이므로 OS가 서비스를 종료한 뒤 자동 재개하지 않습니다.
- 포그라운드 서비스와 WakeLock이 모든 절전 정책을 무효화하지는 않습니다. Doze는 네트워크를 제한하고 WakeLock을 무시할 수 있습니다. 따라서 일반적인 홈 이동 지원과 모든 기종에서 화면 잠금·장시간 절전 성공을 구분합니다.
- 사용자 보고: 직전 유튜브 작업이 이번에는 잘 됐다고 확인했습니다. 백그라운드 전체 검증·모든 연결 문제 해결로 확대 해석하지 않습니다.

공식 근거:

- https://developer.android.com/guide/components/activities/tasks-and-back-stack
- https://developer.android.com/develop/background-work/services/fgs
- https://developer.android.com/training/monitoring-device-state/doze-standby

## 주요 변경 파일

- app/src/main/AndroidManifest.xml
- app/src/main/java/app/bandmixer/mk2/separation/SeparationService.kt
- app/build.gradle.kts: versionCode 9 / versionName 0.3.8-android.
- README.md

## 직접 검증한 사항

```powershell
$env:JAVA_HOME='C:/Program Files/Java/jdk-18.0.2.1'
& .tools/gradle-8.4/bin/gradle.bat -p android lintDebug assembleDebug --console=plain
& .tools/android-sdk/build-tools/34.0.0/aapt2.exe dump xmltree android/BandMixer_Mk2_Mobile_0.3.8.apk --file AndroidManifest.xml
& .tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.8.apk
```

- Lint 및 APK 빌드 BUILD SUCCESSFUL.
- APK 내부 MainActivity launchMode=2(singleTask), versionCode=9, dataSync 서비스 타입·포그라운드 서비스·WAKE_LOCK 권한 확인.
- APK v2 서명 확인. 모델 포함 및 웹 JS와 소스 일치 확인. DEX에 기존 downloadAudio 복구 구현이 포함된 것을 확인했습니다.
- 실행 화면 재사용 수정만 포함하여 오디오·네트워크 테스트는 재실행하지 않았습니다.
- APK: BandMixer_Mk2_Mobile_0.3.8.apk, 210,974,666 bytes.
- SHA-256: 9c824c915d55d5ef713f19d7be83d1a24d218466db992069ccf8fc5099fdec5d
- 기록: build-verification-0.3.8.log, apk-manifest-0.3.8.log, apk-signature-0.3.8.log, apk-verification-0.3.8.json.

## 검증하지 못한 사항과 이유

연결 기기가 없어 알림 반복 누르기·실제 Activity 수·홈 이동·화면 잠금·절전 모드에서 다운로드 및 분리 완료를 실기기에서 검사하지 못했습니다. 소스와 APK 설정 확인을 실기기 실행 검증으로 간주하지 않습니다.

## 사용자에게 필요한 조치

기존 앱을 삭제하지 말고 0.3.8 APK로 업데이트합니다. 다운로드 중 홈으로 이동한 뒤 알림을 반복해서 눌러 같은 화면으로 복귀하는지 확인합니다. 분리 중에도 같은 절차와 화면 잠금 후 완료 여부를 확인합니다. 강한 절전에서만 중단되면 휴대폰의 앱 배터리 제한 설정을 확인합니다.
