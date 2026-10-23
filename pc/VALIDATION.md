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
