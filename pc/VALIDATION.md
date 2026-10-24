# 실행 기록

## 0.3.0 — CPU 전용·밝은 테마 — 2026-10-08

- PyTorch/TorchAudio/TorchVision을 각각 2.8.0+cpu/2.8.0+cpu/0.23.0+cpu로 교체. CUDA 런타임과 GPU 재시도 경로 제거. CPU 2스레드 제한은 다시 도입하지 않음.
- 화면·버튼·입력·팝업·활성/비활성 상태를 밝은 테마로 변경. 왼쪽 라이브러리 접기/펼치기 및 선택한 곡 저장 폴더를 탐색기로 여는 명령 추가. 곡이 있으면 상단 드롭 안내를 숨기고 완료 상태·믹서 안내·중복 도움말을 제거. 진행/실패 상태는 유지.
- 단일 오프라인 EXE 배포로 복귀. 외부 runtime.zip/PowerShell 압축 해제 단계 제거. 업데이트 시 설치 폴더의 이전 GPU 런타임을 정리한 뒤 CPU 런타임 설치. AppData 곡/설정 스키마·저장 위치는 유지.
- 실제 실행: pip CPU 전용 패키지 교체, pip freeze, `scripts/prepare-runtime.py --skip-model-download`, `scripts/dev.ps1 -Package`. 내장 CPU 런타임 import 및 torch.version.cuda is None 확인, 모델 해시/worker 일치 확인, TypeScript/Vite·Rust/C++ release 및 NSIS 설치 파일 생성 성공.
- 산출물: `Build/BandMixer Mk2_0.3.0_x64-setup.exe`, 649,476,430 bytes(619.39MiB). SHA256 `fd96c6586e3a5ab3ab37c8783e150c4c67320de70e4395e238c5d6bbc96f9442`. 이전 GPU 배포 ZIP 2.85GiB 대비 약 79% 감소. 패키징용 런타임 4.21GiB에서 1.025GiB로 감소.
- 완성 EXE를 보존한 뒤 이번 빌드 캐시(target/dist)·패키징용 런타임 사본과 해시가 일치하는 기존 GPU 배포 ZIP을 정리. 프로젝트 파일 합산 용량 5.87GiB. 사용자 설치 폴더·AppData 곡·설정에는 변경하지 않음.
- 실제 설치/업데이트/제거, UI 표시/접기/탐색기 실행, CPU 추론 속도/음질/청취는 검증하지 않음. 추가 기능·성능 테스트를 실행하지 말라는 사용자 요청에 따라 빌드와 패키징에 필요한 확인만 수행.
- 사용자 조치: 앱 종료 후 새 EXE를 기존 설치 위치에 실행. runtime.zip 불필요. 다음 개발/패키징 전 CPU 런타임을 prepare-runtime.py로 재생성 필요.

## 프로젝트 용량 정리 — 2026-10-08

- 실제 파일 크기 합산 후 재생성 가능한 `src-tauri/target`, `src-tauri/resources/runtime`, `artifacts`, `dist`만 절대 경로와 workspace 포함 여부를 확인하여 PowerShell Remove-Item으로 삭제.
- 정리 후 프로젝트 논리 용량 11.33GiB. F드라이브 여유 공간은 358,223,872 bytes에서 13,498,740,736 bytes로 증가(약 12.24GiB 회수).
- 소스, 모델, 개발 Python/Rust 도구 및 최신 `Build/BandMixer_Mk2_0.2.1_Offline.zip` 존재 확인. 설치된 앱 및 AppData 곡·설정은 변경하지 않음.
- 아래 이전 검증 결과는 역사적 기록이며 해당 artifacts 로그·화면·임시 파일은 이번 정리로 삭제됨. 추가 빌드·기능 테스트는 실행하지 않음.
- 다음 개발 실행/패키징 전 `scripts/prepare-runtime.py --skip-model-download`로 런타임 재생성 필요. Rust 캐시는 다음 빌드에서 자동 재생성.

## 0.2.1 — 2026-10-08

- 기존 Tauri 제거 화면의 데이터 삭제 체크박스를 재사용하고, 문구를 '분리 음원·설정·캐시도 모두 삭제 (복구 불가)'로 명확히 변경. 선택 시 Roaming/Local AppData의 앱 전용 폴더 삭제, 업데이트 시 데이터 보존이라는 기존 경계를 유지.
- 작업별 요청·로그·Numba 임시 캐시를 완료·실패·취소 후 정리. 다음 실행 시 기존 jobs와 UUID 형식의 미완성 .pending 폴더 정리. 제거 시 jobs는 체크박스와 관계없이 정리.
- 런타임 설치 실패 시 앱 설치 폴더 안의 runtime.new 정리. 공용 WebView2·사용자가 내려받은 설치 패키지·원본 음원은 삭제 대상이 아님.
- 실제 실행: `node node_modules/@tauri-apps/cli/tauri.js build --config src-tauri/tauri.offline.conf.json`. TypeScript/Vite, Rust/C++ release 및 NSIS 설치 프로그램 생성 성공. 최초 sandbox EPERM 및 언어 파일 중복 BOM 오류를 해결한 뒤 빌드 완료.
- 생성된 NSIS 소스에서 명확한 삭제 문구와 AppData/LocalAppData 삭제 조건을 확인. 변경 없는 기존 runtime.zip의 SHA256 일치를 확인하고 새 설치 EXE와 묶어 ZIP 생성.
- 산출물: `Build/BandMixer_Mk2_0.2.1_Offline.zip`, 3,055,135,529 bytes. SHA256 `d483095fbba5dcbc4ab568f0054ac1012deb2301ef123a774ebf226b36f2cbed`.
- 실제 설치·제거·분리·청취·성능 및 비정상 종료 복구 실행은 수행하지 않음. 추가 자동 테스트 중단 요청을 준수하여 빌드·패키징·생성 소스 확인만 수행. 사용자의 현재 설치 폴더와 AppData 데이터에는 변경하지 않음.

## 0.2.0 — 2026-10-08

- GPU 자동 사용(CUDA 12.6), GPU 사용 불가 시 CPU 및 GPU 처리 오류 시 CPU 재시도, CPU 2스레드 제한 제거.
- 전체 출력·카운트인에 적용되는 마스터 볼륨 추가. 기존 라이브러리는 기본 100%이며 저장 위치·곡 ID는 유지.
- 불필요한 문구 삭제, 푸른색·남색 테마, 화면·Windows 앱의 파형 아이콘 적용.
- 실제 확인: 내장 런타임 CUDA 12.6, GPU 인식 `NVIDIA GeForce RTX 3060 Ti`, TypeScript/Vite·Rust·C++ release 빌드, NSIS 설치 프로그램 및 오프라인 ZIP 생성 성공.
- 산출물: `Build/BandMixer_Mk2_0.2.0_Offline.zip`, 약 2.85GiB. 내부에 292.15MiB 설치 프로그램과 2.56GiB `runtime.zip` 포함. 설치 시 runtime SHA256을 확인하고 추출한다.
- 추가 분리·성능·설치 실행 테스트 및 실제 출력 청취는 수행하지 않음. 아래 0.1.0 기록을 0.2.0의 실행 검증으로 간주하지 않음.

## 이전 0.1.0 기록

2026-10-07. 사용자 요청에 따라 추가 자동 테스트·성능 측정은 중단했습니다. 최종 수정 이후에는 빌드·설치 파일 생성만 수행합니다.

## 0.1.0 산출물

- 최종 `npm.cmd run package` 실행 성공. Rust·C++ release 빌드와 TypeScript/Vite 빌드를 통과했습니다.
- 설치 파일: `src-tauri/target/release/bundle/nsis/BandMixer Mk2_0.1.0_x64-setup.exe`, 약 619.37MiB.
- CPU 분리 런타임·htdemucs 모델·C++ 런타임·WebView2 오프라인 설치 지원을 포함했습니다.
- 최종 설치 파일 자체를 설치·실행하는 추가 검증은 수행하지 않았습니다.

## 중단 전에 실제로 확인한 내용

- `npm.cmd run build`: TypeScript 검사·프런트엔드 빌드 통과.
- `cargo test --manifest-path src-tauri/Cargo.toml`: 설정 범위, 저장 경로, JSON 저장·복원 3개 통과.
- `scripts/test-native.py`: 네이티브 스트리밍 렌더링·파트 상쇄 동기화·뮤트·탐색·반복 확인. 1.00/0.75/0.50배속에서 440Hz 신호 유지, 출력 길이 176400/235200/352800 프레임.
- `python -m unittest discover -s tests -p test_worker.py -v`: 한글·공백 경로, 명시적 무음 채우기, 원본 보존, 손상·누락 파일 처리 3개 통과.
- 내장 Python과 모델로 실제 8초 음원 CPU 분리: 4개 스테레오 float WAV, 각 352800프레임·44100Hz. 단독 worker 측정 30.005초, 최대 working set 약 1861MiB. 합성 음원으로 기능만 확인했으며 실제 음악의 분리 품질 평가가 아님.
- 실제 Windows 앱 UI에서 분리 등록·재생·일시정지·뮤트 저장·속도·4박 카운트인·재개·탐색·취소·손상 파일 처리를 확인.
- 재시작 후 곡·설정 복원, 기존 기타 폴더의 누락 파트 비활성화·길이 안내·무음 채우기·커버 표시·원본 보존을 확인.
- SDK용 정적 `.lib`를 배포 사본에서 제외한 후 내장 CPU 런타임 import 확인. 런타임은 약 1049MiB이며 모델·WebView2 설치 지원은 별도 추가됨.

## 직접 확인하지 않은 내용

- 최종 프로세스 종료 보호·반복 전환·카운트인 변경 처리의 실행 검증: 추가 테스트 중단 요청 이후 수정이므로 빌드만 확인함.
- 실제 음악의 분리 음질, 실제 스피커·헤드폰 출력 청취.
- WebView2·Python이 없는 별도 Windows PC에서 인터넷을 끊은 신규 설치.
- 긴 실제 곡·다양한 오디오 장치의 성능, 장치 분리·교체 상황.
- 실패한 중간 프로파일 자료는 재생 전용 성능 근거로 사용하지 않음.

개발용 검증 앱과 worker는 중단했습니다. 커밋·푸시는 수행하지 않았으며 기존 Unity BandMixer 원본은 수정하지 않았습니다.

## 2026-10-18 PC FLAC 저장 수정

- 기존 릴리스 폴더의 `resources/runtime/worker.py`가 WAV 출력 버전인 것을 확인했습니다. 원본 작업 코드와 배포 리소스를 빌드 시 동기화하며, 패키징 진입점에서도 동기화 후 기존 리소스 검사를 실행하도록 수정했습니다.
- 분리 전 변환은 `input.flac`, 유튜브 추출은 `source_audio.flac`, 최종 네 파트는 PCM_24 FLAC을 사용합니다. 기존 라이브러리의 WAV는 삭제·변환하지 않습니다.
- `.venv/Scripts/python.exe -B -m unittest discover -s tests -p test_worker.py -v`: 5개 통과. 실제 FFmpeg 가져오기·무음 채우기·원본 보존과 모의 모델의 중간/결과 FLAC 저장, 모의 유튜브 추출 설정 및 썸네일 유무를 확인했습니다. 유튜브 테스트는 네트워크를 사용하지 않습니다.
- `.venv/Scripts/python.exe -B scripts/test-separation.py`: 내장 Python·모델로 8초 합성 음원 CPU 분리 통과. 결과 폴더에는 네 FLAC만 있으며 각 352800프레임·44100Hz·2채널·PCM_24, 파일 헤더 `fLaC`을 확인했습니다.
- `.tools/cargo/bin/cargo.exe test --manifest-path src-tauri/Cargo.toml --offline`: 3개 통과. 최초 실행은 시스템 임시 폴더 접근 거부로 저장 테스트가 실패했으며, TEMP와 TMP를 작업 폴더의 `artifacts`로 지정하여 재실행했습니다.
- Python 변경 파일의 AST 구문 검사, 원본과 내장 작업 코드의 바이트 일치 확인, TypeScript 검사와 Vite 빌드, Rust 릴리스 빌드 통과.
- 실제 유튜브 다운로드, 재생 음질 청취, 설치 파일 설치 후 UI에서 새 곡 분리는 직접 검증하지 않았습니다.

## 2026-10-18 설치 시 라이브러리 경로 선택 (0.3.3)

- 설치기에 한국어/영어 저장 위치 선택 화면을 추가했습니다. 최초에는 기존 AppData 라이브러리를 제안하며, 재설치 시 저장된 경로를 표시합니다. 다른 폴더를 선택해도 기존 라이브러리를 이동·삭제하지 않습니다.
- 앱은 설치기가 UTF-16LE BOM 형식으로 저장한 `library-path.txt`를 읽습니다. 설정 파일이 없으면 기존 기본 경로를 사용하며, 설정이 손상되면 빈 라이브러리로 대체하지 않고 오류를 반환합니다.
- 커버 이미지의 접근 허용 범위에 선택한 라이브러리를 추가했습니다. 작업 로그·캐시의 위치와 시작 시 정리 대상은 라이브러리의 상위 폴더 대신 앱 전용 AppData `jobs`로 고정했습니다.
- `cargo test --manifest-path src-tauri/Cargo.toml --offline` (TEMP/TMP=`artifacts`): 5개 통과. 기본 경로, 한글·이모지 경로, 재호출 시 경로 유지, 기존 라이브러리 보존, 손상된 설정 거부를 확인했습니다.
- `.venv/Scripts/python.exe -B scripts/test-installer-storage.py`: 실제 NSIS 저장 훅을 격리된 임시 폴더용 테스트 설치기로 컴파일하고 두 번 실행해 최초 설정·재설치 복원·한글 및 이모지 경로·기존 파일 보존을 확인했습니다. 실제 앱 설치 및 사용자 AppData 변경은 수행하지 않았습니다.
- `.venv/Scripts/python.exe -B -m unittest discover -s tests -p test_worker.py -v`: FLAC 저장 회귀 테스트 5개 재통과.
- 새 저장 위치를 선택하는 실제 설치 화면 조작, 설치 후 앱의 커버 표시·새 곡 분리·재생은 직접 검증하지 않았습니다. 위 NSIS 검증은 UI 조작 검증이 아닙니다.
- `.venv/Scripts/python.exe scripts/package-offline.py`: CPU 리소스 검사, TypeScript/Vite 및 Rust 릴리스 빌드, NSIS 패키징 성공. `Build/BandMixer Mk2_0.3.3_x64-setup.exe` 생성(약 624.71MiB). 원본·내장·릴리스 폴더의 worker 바이트 일치와 0.3.3 버전 일치를 확인했습니다.

## 2026-10-23 MP3 128kbps 저장 및 패키징 설치 파일 (0.3.3)

- 새 분리와 파트 가져오기 결과를 44.1kHz 스테레오 MP3 128kbps로 저장하는 소스(`9e3b2d2`)와 재생 복구·캐시 재사용을 통합 반영하고 오프라인 NSIS 설치 파일을 빌드/패키징했습니다.
- 기존 라이브러리의 WAV/FLAC 곡은 변환하지 않고 그대로 재생합니다.
- 패키징 전 기존 0.3.3 설치 파일은 `Build/BandMixer Mk2_0.3.3_x64-setup-20261018.exe` 및 `.sha256`으로 보존했습니다.
- 실제 실행 검사:
  - `npm.cmd run build`: `check-patch-notes.mjs` 패치 노트 검사, TypeScript 타입 검사(`tsc --noEmit`), Vite 프로덕션 빌드 통과.
  - `.\scripts\dev.ps1 -Check` (`cargo test --manifest-path src-tauri/Cargo.toml`): 설정 범위, 라이브러리 저장/복구/교체, 경로 탈출 방지, 저장 경로 유지/보존, 다운로드 캐시 정리 6개 통과.
  - `python -m unittest discover -s tests -p test_worker.py`: 가져오기 인코딩(MP3 128kbps), 무음 채우기, 원본 보존, 분리 파트 쓰기, 다운로드 캐시 재사용/검증/정리 8개 통과.
  - `python scripts/test-native.py`: 1.00/0.75/0.50 배속 네이티브 전송/동기화/뮤트/반복 및 버퍼 지연/카운트다운 검사 통과.
  - `python scripts/test-separation.py`: 내장 Python·Demucs 모델로 8초 합성 음원 실제 CPU 분리(16.662초, 피크 1793.45MiB) 및 4파트 MP3(각 352,800프레임, 129,192 bytes, 128kbps) 생성 통과.
  - `python scripts/check-release.py`: CPU 런타임 import, Demucs 모델 해시 일치, `worker.py` 동기화 일치, 라이선스/의존성 게이트 통과.
  - `.\scripts\dev.ps1 -Package` (`package-offline.py`): Tauri release 최적화 빌드, makensis 단일 오프라인 설치 파일 생성 완료.
- 산출물:
  - `Build/BandMixer Mk2_0.3.3_x64-setup.exe`, 655,737,881 bytes (625.36 MiB)
  - SHA-256: `5533ac552e463418522eb024554fee3a066c1fb35645539b259e0a9141a4f470`
  - `.exe.sha256` 해시 일치 확인
- 직접 확인하지 않은 내용:
  - 실제 설치본 실행 후 Windows UI에서의 음원 분리 및 실제 스피커/헤드폰 청취 음질.
  - 실제 YouTube 네트워크 다운로드 및 장치별 하드웨어 출력 지연.

## 2026-10-24 HTDemucs FP32 ONNX 네이티브 전환 (0.3.3 미배포)

- 기준 소스: `e381211` 위 미커밋 변경. 커밋·푸시하지 않았으며 모바일은 수정하지 않았습니다.
- 기존 HTDemucs `955717e8` 가중치를 유지합니다. C++에서 STFT/역변환·정규화·7.8초 청크·overlap 0.25·shift 1을 처리하고 ONNX Runtime CPU 4스레드로 FP32 신경망을 실행합니다. Rust 작업 프로세스는 기존 Windows Job Object의 취소/종료 경계를 재사용합니다.
- 디코딩은 기존 작업 코드의 24-bit FLAC 경계를 유지합니다. 분리·가져오기 결과는 44.1kHz 스테레오 MP3 128kbps이며 WAV 중간 파일은 만들지 않습니다. 기존 라이브러리·원본·로컬 개발 Python/.th 파일은 보존합니다.
- 번들은 명시한 ONNX·ORT·FFmpeg·독립 yt-dlp 및 라이선스만 포함합니다. 앱의 범용 Python/PyTorch는 제외하지만 `yt-dlp.exe` 내부 Python까지 제거한 것은 아닙니다. Tauri UI·WebView2 오프라인 설치 동봉을 유지합니다.

### 고정 모델과 런타임

- 원본 `.th`: SHA-256 `8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4`.
- `htdemucs_core_fp32.onnx`: 174,262,530 bytes, SHA-256 `25f3bdcb79ed9abc22b347dc65b9662ce6f8f7e266397862cfeed1716f63763d`. `export-demucs-onnx.py`를 별도 `artifacts/repro-export`에 재실행하여 동일 해시를 확인했습니다. 로그: `artifacts/export-repro.log`.
- ONNX Runtime Windows x64 1.17.1, yt-dlp 2026.10.21. 배포 URL·DLL/헤더/실행 파일 해시는 `separation/native-dependencies.json`으로 고정합니다. Python 비교 도구의 ORT 1.30.0과 별도로 실제 네이티브 ORT 1.17.1 결과를 검사했습니다.

### 직접 실행한 검사 (`pc/` 기준)

- `python scripts/generate-dsp-vectors.py`, `python scripts/build-native-demucs.py`, `artifacts/test_dsp_standalone.exe`: MSVC 네이티브 빌드 및 DSP 비교 통과. STFT 최대 오차 `1.144409e-5`, 역변환 최대 오차 `5.960464e-8`, 처음/끝 2048샘플 오차 `<5e-8`, DC/Nyquist 허수 영향 0.
- `python scripts/verify-demucs-parity.py`: 설치된 Demucs `apply_model`과 Python/ORT 전체 분리 비교. 별도 감독 재검증 보고서 `artifacts/supervisor_demucs_full_parity_validation.json`의 다중 청크 최대 오차 `1.7798e-5`, SNR `81.61dB`.
- `python scripts/verify-native-parity.py`: 실제 C ABI와 원본 `apply_model` 비교 5종(무음 4초, 스테레오 3.5초, 경계 임펄스를 포함한 스테레오 12초, 8.5초의 shift offset 0/22050) 통과. 비무음 SNR `99.4~110.0dB`, 최대 절대 오차 `<3.94e-5`. 콜백 취소 반환 코드도 확인했습니다. 보고서: `artifacts/demucs_native_parity_validation.json`. 합성 입력 수치 비교이며 실제 음악 청취 결과가 아닙니다.
- `python scripts/test-native-worker.py --exe src-tauri/target/release/bandmixer-mk2.exe`: 실제 릴리스 실행 파일의 분리·가져오기·무음 채우기·한글 경로·원본 보존·기존 캐시 재사용·URL 범위 거부·작업 중 강제 종료를 검사합니다. 독립 yt-dlp는 로컬 HTTP FLAC 서버로 다운로드 인자·진행률·길이를 검사합니다. 외부 YouTube 성공을 의미하지 않습니다.
- `python scripts/test-separation.py`: debug 실행 파일로 8초 합성 입력 실제 분리, 4파트 각각 352,800프레임·129,192 bytes·44.1kHz 스테레오 MP3 생성 통과. 9.839초, 작업 프로세스 피크 2525.55MiB. 이 측정은 마지막 디코딩 FLAC 경계 복원 전 결과이며 최종본 성능 측정으로 사용하지 않습니다. 기본 ORT arena의 약 4983MiB 피크를 줄였지만, 이전 Python 측정 1793.45MiB보다 높아 메모리 절감으로 보고하지 않습니다. 긴 실제 곡의 피크 메모리·임시 디스크는 미측정입니다.
- `.\scripts\dev.ps1 -Check`: Rust 7개 검사 통과. 처음 시스템 TEMP 접근 거부가 있었으며 TEMP/TMP를 `pc/artifacts/test-temp`로 지정해 통과했습니다.
- `python -B -m unittest discover -s tests -p test_worker.py`: 기존 참고 Python worker 회귀 8개 통과. 배포 네이티브 검증과 구분합니다.
- `python scripts/test-native.py`: 기존 WAV·FLAC·MP3 재생의 1.00/0.75/0.50 배속, 동기화·뮤트·반복 및 버퍼/카운트다운 검사 통과. 기존 C++ 변환 경고는 남습니다.
- `npm.cmd run build`: 패치 노트·TypeScript·Vite 검사 통과. `python scripts/check-release.py`: 고정 해시·자원 allowlist·실행 도구 버전·라이선스·WebView2 offline 설정 통과.
- `.\scripts\dev.ps1 -Package`: 최적화 Rust 빌드와 NSIS 패키징. 최초 샌드박스 실행은 NSIS 도구 다운로드 DNS 실패 후, 허용된 네트워크 환경에서 성공했습니다. 로컬 HTTP 검사도 샌드박스 소켓 접근 거부 후 허용 환경에서 실행했습니다.

### 검증 한계와 사용자 확인

- 실제 사용자 PC에 설치하거나 라이브러리 설정·사용자 AppData를 변경하지 않았습니다. 설치 UI·앱 UI에서의 취소/종료·실제 음악 분리 청취·외부 YouTube 다운로드·장치 출력 지연은 미검증입니다.
- 설치 후 기존 라이브러리 표시, 실제 곡의 분리/4파트 청취/재생, 다운로드와 취소를 확인해야 합니다. 수치 비교 통과만으로 체감 음질이 동일하다고 확정하지 않습니다.
- 기존 `Build/BandMixer Mk2_0.3.3_x64-setup.exe` (655,737,881 bytes, SHA-256 `5533ac552e463418522eb024554fee3a066c1fb35645539b259e0a9141a4f470`)는 보존합니다. 네이티브 중간 산출물 `*-native-20261024-011335.exe`는 최종 입력 디코딩 수정 전 파일이며 전달 대상에서 제외합니다. 최종 산출물은 아래 추가 기록을 따릅니다.

### 최종 전달 산출물

- `Build/BandMixer Mk2_0.3.3_x64-setup-native-20261024-012017.exe`: **430,128,955 bytes (410.20MiB)**. 기존 625.36MiB 대비 **34.41% 감소**. 동일하게 WebView2 offline installer를 동봉한 조건입니다.
- SHA-256: `0169517094593020b303ef3677eb3b4e207cf5cf1cdb85ce4d3335b8dc8b1427`. `.exe.sha256`과 일치하고 기존 설치 파일 해시도 유지됨을 확인했습니다. 기록: `artifacts/native-installer-validation.json`.
- 마지막 24-bit FLAC 디코딩 경계 수정 후 `dev.ps1 -Package`를 다시 실행해 성공했습니다. 이 최종 release 실행 파일로 위 `test-native-worker.py --exe ...release...` 전체 회귀도 재통과했습니다.
- 실제 생성된 `src-tauri/target/release/nsis/x64/installer.nsi`의 `File` 목록에서 Python 실행 파일·site-packages·`.th`·`worker.py` 제외, ONNX/ORT/FFmpeg/yt-dlp 포함 및 WebView2 offline installer 경로를 확인했습니다. 파일 목록 기록: `artifacts/native-installer-file-list.txt`. 설치 파일 실행/설치 검증은 아닙니다.
- 변경/추가 Python 스크립트 10개 구문 검사 및 소스 diff 공백 검사 통과. 신규 파일까지 스테이징한 검사에서는 원문 그대로 보존한 `yt-dlp-THIRD-PARTY.txt`의 후행 공백이 보고되어 이 외부 라이선스 파일만 제외해 확인했습니다. 마지막 패키징 뒤 변경한 문서는 동작 소스에 영향을 주지 않습니다.


## 2026-10-24 YouTube 대기열 및 iOS 기능 비교 (0.3.3 미배포)

- 기준 소스 `8d8f540` 위 PC 미커밋 변경. Android의 동시 작업 변경은 수정/포함하지 않았습니다. 커밋·푸시하지 않았습니다.
- 여러 링크 일괄 검증·FIFO·단일 작업·처리 중 추가·실패 후 다음 곡·재시도·삭제·현재 곡 취소 후 멈춤·재실행 복원을 구현했습니다. `youtube-queue.json`만 추가하며 기존 `library.json`과 완료 곡 형식은 유지합니다. 라이브러리에 이미 등록된 큐 ID는 복원에서 제외합니다.
- 작업 전환의 메타데이터 변경은 mutex로 직렬화하고 WebView 이벤트는 잠금 해제 뒤 전달합니다. 종료 시 UI 스레드에서 작업 join을 기다리지 않고 별도 종료 스레드에서 정리한 뒤 종료합니다. 개발 자원 탐색도 Python 실행 파일 대신 ONNX 존재를 확인합니다.
- 사용자 추가 검증 중단 요청 전에 실행한 검사:
  - `npm.cmd run build`: 패치 노트·TypeScript·Vite 통과.
  - `dev.ps1 -Check` (TEMP/TMP=`pc/artifacts/test-temp`): Rust 9개 통과. 큐 원자적 일괄 검증/FIFO/상태/재시도/취소/손상 파일 보존/등록 ID 제외 복원 포함.
  - `cargo build --manifest-path src-tauri/Cargo.toml --features custom-protocol`: debug 앱 빌드 통과.
  - `node scripts/test-youtube-queue.mjs` (Playwright를 번들 NODE_PATH로 제공): 실제 Tauri IPC와 WebView2 UI 통합 검사 통과. 보고서 `artifacts/queue-tests-1792779936943/results.json`, 화면 `cancelled.png`.
  - 격리된 새 앱 데이터/라이브러리에서 합성 FLAC 완성 캐시를 사용했습니다. 4곡 등록, 실패 후 다음 곡 처리, 처리 중 추가, 입력 오류 시 부분 등록 방지/텍스트 유지, 재시도, 취소, 삭제/재개, 처리 중 창 닫기 및 재실행 복원, 미완성 곡 미등록을 확인했습니다. 사용자 라이브러리는 사용하지 않았습니다.
  - 최초 통합 검사들은 종료 대기 및 대소문자만 다른 가상 영상 ID의 Windows 캐시 경로 충돌 때문에 실패했습니다. 종료 처리를 수정하고 테스트 영상 ID를 서로 충돌하지 않게 변경한 뒤 통과했습니다. 캐시 경로의 대소문자 충돌 자체는 기존 구현의 미해결 사항으로 비교 문서에 남겼습니다.
  - `node scripts/test-presentation.cjs`, `node scripts/test-patch-notes.mjs`: 기존 진행 표시/탐색/패치 노트 검사 통과.
- 사용자가 이후 검증은 직접 수행한다고 요청하여 추가 기능 검증은 중단하고 설치 파일 빌드만 마무리합니다. 위 결과는 이 요청 전에 관찰한 결과입니다.
- iOS 소스/브리지/공유 웹을 비교한 결과는 `IOS_FEATURE_PARITY.md`에 기록했습니다. 청크 이어하기, 네이티브 A–B 반복, 지속 진단, 메모리별 보호, 부분 전송 복구, 커버 처리 및 취소 캐시 정책 차이가 남습니다.
- 외부 YouTube 성공·실제 음악 청취·최종 설치 파일을 실제 설치한 동작은 확인하지 않았습니다. 가상 영상 ID 캐시가 충돌한 실패 실행에서 yt-dlp의 지원 JS 런타임 부재 경고도 관찰했습니다. 대기열 통과와 실제 YouTube 추출 통과를 구분합니다.
- 이전 `*-native-20261024-012017.exe`는 대기열 구현 전 파일입니다. 이번 설치 파일은 아래 산출물 기록을 따릅니다.

### 대기열 포함 설치 파일 빌드

- `dev.ps1 -Package`: 고정 자원 게이트·TypeScript/Vite·Rust release·NSIS 빌드 성공. 이전 설치 파일은 보존했습니다.
- `Build/BandMixer Mk2_0.3.3_x64-setup-native-20261024-032938.exe`: 430,152,942 bytes (410.23MiB), 버전 0.3.3.
- 빌드 스크립트 생성 SHA-256: `f9ce17df1f5724cf330137a7fc75755ca049490abe961ab63948fa77331c700a` (`.exe.sha256` 동반 생성).
- 이후 추가 기능 검증/설치 실행은 수행하지 않았습니다. 사용자가 새 설치 파일에서 여러 링크 등록·실제 다운로드·분리·취소·재실행을 확인합니다. 이 기록 뒤 변경은 문서뿐입니다.


## 2026-10-24 PC 4/6스템·사용자 테마 (0.3.3 미배포)

### 구현과 호환

- 기존 4스템 네이티브 모델 유지, 공식 htdemucs_6s를 FP32 코어 ONNX로 추가. 파트 수는 곡/작업/대기열에 저장하고 누락된 기존 값은 4로 해석한다. 기존 저장 인덱스 뒤에 기타·피아노를 추가한다.
- 원본 가중치: 54,996,327 bytes / SHA-256 `34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd`.
- 6스템 코어 ONNX: 114,558,100 bytes / SHA-256 `c7a833f541da2204bd5b9764a8c71d23c4d09f47dfecba3c9c1b9fdf385cc9e8`. 앞선 공개 변환본 258MB를 사용한 추정 대신 이번 실제 산출물을 기준으로 한다.
- 테마는 기존 CSS 토큰을 공통 정의로 옮겼고 4스템 외형을 보존한다. 선택창과 제작 팔레트는 항상 여섯 파트를 개별 표시한다. 사용자 테마의 실제 4스템 믹서만 기타·피아노 혼합색을 사용한다.

### 직접 실행한 기본 검사

- `.venv/Scripts/python.exe -B pc/scripts/export-demucs-onnx.py --stems 6`: 공식 원본 해시, ONNX 형상·출력 순서, checker, 원본 PyTorch 비교 통과. 최대 오차 2.65955925e-4 / RMSE 2.64969949e-5 / SNR 83.23dB / 전부 유한값. `pc/artifacts/demucs_6s_onnx_parity_report.json`.
- `npm.cmd run build` 및 Cargo custom-protocol debug 빌드: TypeScript·Vite·Rust·C++ 컴파일 통과. 최종 변경은 설치 파일 빌드에서 다시 컴파일한다.
- `cargo test --manifest-path src-tauri/Cargo.toml`: 11개 통과. 새 저장 호환·배열 길이 검증과 혼합 대기열 설정 유지 포함. 최초 Windows 임시 폴더의 파일 교체 권한 오류는 테스트 TEMP/TMP를 `pc/artifacts/test-temp`로 바꿔 해결했다. 통과 이후 테스트 전체를 반복하지 않았다.
- 실제 debug EXE의 `--audio-worker`로 1초 합성 FLAC을 4/6스템 각 1회 분리. 각각 MP3 4/6개와 44,100 frames·44.1kHz·stereo 확인. `pc/artifacts/six-stem-smoke/result.json`.
- 사용자 라이브러리와 분리된 `pc/artifacts/six-stem-app`에서 앱 실행. WebView 프로필도 별도로 사용해 기존 설치 앱을 보존했다. 760×620 뷰포트에서 발견한 카드 겹침을 수정 CSS 적용 후 화면으로 확인: `pc/artifacts/six-stem-minimum.png`. 실제 Windows 창 크기·DPI의 모든 조합을 확인한 것은 아니다.
- 사용자 테마 1개 제작·저장·화면 재로드 복원, 마지막 6스템 선택 복원과 테마의 6파트 색 예시 확인. 4/6파트 재생 상태가 각각 진행하고 오류가 없음을 확인했으며 마스터 음량 0으로 실제 청취와 구분한다. `pc/artifacts/six-stem-ui-smoke.json`.
- 화면 검사 도중 숨겨진 테마 버튼은 라이브러리를 접어 접근하도록 검사 경로를 수정했고, UI 비동기 전환은 완료 후 상태를 확인했다. 이미 통과한 분리·수치 비교는 다시 수행하지 않았다.

### 사용자에게 인계

- [USER_VALIDATION_6STEM.md](USER_VALIDATION_6STEM.md)에 에이전트 확인과 사용자 확인을 분리했다.
- 실제 음악 분리 품질·청취, 모든 파트 음량/뮤트, 탐색/반복/속도 동기화, 실제 YouTube 혼합 대기열과 취소·재시도, 테마 편집·삭제·다수 목록·색 대비, 완전 종료 후 복원과 실제 설치 후 동작은 사용자 확인이다.
- 장시간 곡·반복 취소·모든 테마 조합·성능 벤치마크는 수행하지 않았다. 소스와 결과 문서는 미커밋이며 기존 작업과 Android/iOS 파일은 보존했다.

### 최종 설치 파일

- `pc/scripts/dev.ps1 -Package`: 최종 프런트엔드·Rust·C++ 릴리스 빌드 및 오프라인 NSIS 생성 성공. NSIS 도구 다운로드의 제한된 네트워크 오류를 해결한 뒤 패키징을 완료했다.
- 파일: `F:/workspace/BandMixer_Mk2/pc/Build/BandMixer Mk2_0.3.3_x64-setup-native-20261024-230037.exe`.
- 버전: 0.3.3 / Windows x64. 기존 산출물은 보존했다.
- 크기: 494,205,198 bytes (471.31 MiB). 기존 4스템 네이티브 설치 파일 430,152,942 bytes 대비 +64,052,256 bytes (+61.08 MiB, +14.89%).
- SHA-256: `5a4012f8842bf617c4ed02075ded026da5cc03bcf5a72e310c2ee546bc06c6f2`. 생성된 `.exe.sha256`와 일치함을 직접 비교했다.
- 릴리스 사전 검사는 두 모델·ORT·다운로드 도구 해시와 명시적 리소스 목록을 확인했다. 생성된 `target/release/nsis/x64/installer.nsi`의 File 항목에 `htdemucs_core_fp32.onnx`와 `htdemucs_6s_core_fp32.onnx`가 각각 포함됨을 확인했다. 원본 .th·범용 Python/PyTorch를 포함하지 않는다.
- 기준 HEAD: `8d8f540bceb23204ce854a10308f9cf7fa74ff56` + 현재 미커밋 PC 소스. HEAD 단독 빌드가 아니다. 커밋·푸시는 하지 않았다. 빌드 후 이 결과 문서를 갱신했으며 설치 파일을 다시 빌드하지 않았다.
- 설치 파일 생성·무결성 확인을 완료했으며 실제 설치·업데이트와 설치본 청취는 사용자 확인 대상이다. 추가 성능·반복 검증은 수행하지 않는다.


## 2026-10-24 PC 0.4.1 레이아웃·테마·대기열 수정

### 범위와 원인

- 4스템 카드의 기본 글꼴·버튼 규칙을 기준으로 6스템을 정리했다. 6스템 전용의 과도한 글꼴·버튼 축소와 검정 대비색 치환을 제거했다. 4스템 레이아웃은 사용자가 괜찮다고 보고했고 이후 해당 레이아웃을 추가 변경하지 않았다.
- 6스템의 슬라이더 그룹에 기존 상하 margin이 누적되어 카드 안쪽 공간을 소모했다. 6스템에 한해 중복 margin을 제거하고 재생 패널·타임라인의 여백을 줄여 카드 높이를 확보했다. 글꼴·버튼 크기는 4스템과 공유한다.
- 기타·피아노 혼합색을 쓰는 기존 `.stem-3` 규칙을 4스템에 한정했다. 6스템 OTHER의 활성 음량 버튼은 다른 파트와 같은 색 규칙을 사용한다.
- 4스템 OTHER는 기존 기타 SVG, 6스템 OTHER만 단순 파형 SVG로 분기한다.
- 테마 선택은 제목에만 연결돼 있었고 선택 때 목록을 통째로 재생성했다. 카드 색 예시·빈 영역에도 선택을 연결하고 기존 DOM의 선택 표시만 갱신한다. 팔레트는 한 번에 적용하고 현재 테마 조회 때 배열을 반복 생성하지 않는다.
- 사용자 테마의 배경색과 native color input을 HEX 입력에 연결했다. 배경 밝기에 맞춰 중립 배경·글자색을 구성하며 기존 backgroundColor 없는 테마도 읽는다.
- 화면에서 완료 대기열 항목을 제외하고 미완료 항목/오류가 없으면 영역을 숨긴다. 저장된 대기열 처리·재시도 계약은 유지한다.
- package.json/package-lock.json/Tauri/Cargo manifest/lock의 앱 버전을 0.4.1로 맞췄다. 의존성 버전은 바꾸지 않았다.

### 이번에 직접 확인한 범위

- `npm.cmd --prefix pc run build`: 0.4.1 패치 노트·TypeScript·Vite 빌드 통과.
- Cargo custom-protocol debug 빌드 통과. 분리 모델·네이티브 오디오 소스는 이번 수정에서 변경하지 않았으며 이전 모델 비교·음원 분리를 반복하지 않았다.
- 격리된 테스트 앱에서 테마 색 예시 한 번 클릭으로 millsage 선택을 확인했고 첫 카드 DOM이 유지됨을 확인했다 (`pc/artifacts/ui-041-result.json`).
- 4/6스템의 음량 표시 18px, 원클릭 버튼 10.5px·44px, 보컬 음량 표시 색이 같음을 확인했다.
- 최소 화면에서 부족한 카드 공간을 확인한 뒤 해당 6스템 배치만 수정 CSS로 재확인했다. 카드 높이 약112.7px, 내부 조작부가 카드 안에 위치하며 원클릭 버튼 글자 넘침 없음·재생부 하단597px을 기록했다 (`pc/artifacts/ui-041-layout-fixed.json`). 이후 6스템 OTHER 버튼색과 아이콘은 사용자 피드백에 따라 소스를 수정했다.
- 사용자의 '나에게 검증 맡겨' 지시 이후 추가 구동 검증을 중단했다. 테마 배경색·native 색 선택기·완료 대기열 숨김·최종 OTHER 버튼/아이콘·실제 설치본 화면은 직접 통과로 기록하지 않는다.
- 최종 설치 파일 생성에 필요한 컴파일·패키징만 이어서 수행한다. 상세 수동 확인은 [USER_VALIDATION_0.4.1.md](USER_VALIDATION_0.4.1.md)로 인계한다.

### 0.4.1 최종 산출물

- `pc/scripts/dev.ps1 -Package`: 최종 TypeScript/Vite·Rust/C++ 릴리스 컴파일 및 오프라인 NSIS 생성 성공. 제한된 환경의 NSIS 도구 접근 오류 후 접근 가능한 환경에서 패키징을 완료했다.
- 설치 파일: `F:/workspace/BandMixer_Mk2/pc/Build/BandMixer Mk2_0.4.1_x64-setup-native-20261024-233819.exe`.
- 크기: 494,212,677 bytes (471.32 MiB).
- 빌드 스크립트가 기록한 SHA-256: `c0cff4a942d4cd398a653e87e18aeb7c86f55e9c94d777528fadaa6cfec864c4` (`.exe.sha256`).
- 앱 버전 0.4.1. 기존 4/6스템 모델을 그대로 포함하며 모델 재변환·음원 분리·전체 테스트를 반복하지 않았다. 기존 0.3.3 산출물은 보존했다.
- 최종 설치본 실행·화면·OTHER 활성 버튼색·색 선택기·테마 저장·완료 대기열은 사용자가 검증한다. 사용자 요청 이후 추가 구동 검증은 하지 않았다.
- 소스는 기존 HEAD와 미커밋 PC 변경으로 빌드했다. 결과 기록은 빌드 후 갱신했으며 커밋·푸시는 하지 않았다.
