# BandMixer Mk2

Windows x64용 로컬 음원 분리·파트 연습 앱입니다. 원곡을 4스템 또는 기타·피아노를 추가한 6스템으로 분리하고 각 파트의 볼륨과 뮤트를 조절합니다.

## 사용

`Build/BandMixer Mk2_0.4.1_x64-setup-native-20261024-233819.exe` 하나로 오프라인 설치합니다. 설치 과정의 **라이브러리 저장 위치**에서 분리 음원과 곡 설정을 저장할 폴더를 선택합니다. 런타임·모델·FFmpeg·WebView2 설치 지원을 EXE에 포함하므로 별도 `runtime.zip`, UVR·Python·CUDA 설치나 복잡한 환경 설정이 필요하지 않습니다. 현재 소스는 기존 HTDemucs 가중치를 FP32 ONNX Runtime CPU로 실행하며 추론은 4스레드입니다. 새 네이티브 설치 파일은 기존 파일과 구분되는 `*-setup-native-<시각>.exe`로 생성합니다. 로컬 파일(WAV·MP3·FLAC·OGG)을 선택하거나 놓아서 분리할 수 있으며, 유튜브 링크를 입력하면 음원과 썸네일을 직접 내려받아 선택한 4/6파트로 분리합니다. 분리 완료 결과만 라이브러리에 저장합니다.

- 유튜브 링크 입력 시 제목과 썸네일(커버)을 자동으로 가져오며, 다운로드 진행률을 실시간으로 안내합니다.
- 유튜브 링크는 한 줄에 하나씩 여러 개 넣어 대기열에 등록합니다. 처리 중 추가·실패 곡 재시도·대기 곡 삭제가 가능하며, 취소하면 남은 목록을 멈춥니다. 재실행 후에는 재개 버튼으로 이어서 목록을 처리합니다. 분리 청크 자체의 이어하기는 아직 지원하지 않습니다.
- iOS와의 기능 차이 및 미검증 범위는 [IOS_FEATURE_PARITY.md](IOS_FEATURE_PARITY.md)를 참고하세요.
- 파트별 볼륨·뮤트, 전체 반복, 탐색, 재생·일시정지를 지원합니다.
- 마스터 볼륨은 전체 출력과 카운트인에 적용하며 곡 전환·앱 재시작 후에도 유지합니다. 기존 라이브러리는 기본 100%로 불러옵니다.
- 밝은 배경과 푸른색 강조를 사용하며 글자·버튼·입력창·뮤트·반복·팝업도 밝은 테마에 맞춥니다. 상단 메뉴 버튼으로 왼쪽 라이브러리를 접고 펼칩니다.
- 저장된 곡이 있으면 상단 드롭 안내를 숨깁니다. 분리 상태는 진행 중이나 실패 시에만 표시하며, 완료 안내와 믹서 도움말은 표시하지 않습니다. 새 원곡은 왼쪽 버튼으로 추가할 수 있습니다.
- 곡 옆의 **저장 폴더 열기**에서 해당 곡의 파트 폴더를 탐색기로 엽니다. 새 분리·가져오기 결과는 44.1kHz 스테레오 MP3 128kbps로 저장하고 다운로드·변환 중간 파일은 처리 후 정리합니다. 기존 WAV·FLAC 곡은 변환하지 않고 계속 재생합니다.
- 속도는 0.50–1.00배, 0.05 단위이며 음높이를 유지합니다.
- BPM을 입력하면 처음 재생할 때 4박 카운트인을 합니다. 재개할 때는 반복하지 않습니다.
- 기존 폴더는 **한 곡의 폴더**를 선택합니다. 파일명에 `vocal`, `drum`, `bass`, `guitar` 또는 `other`가 있어야 합니다. 없는 파트는 비활성화하며, 같은 파트가 두 개면 가져오기를 중단합니다.
- 길이가 다르면 먼저 안내합니다. 확인한 경우 짧은 파트 끝에 무음을 채워 맞춥니다. 원본을 자르거나 수정하지 않습니다.
- 커버는 PNG·JPG·JPEG, 10MB 이하입니다. 재생 화면의 커버를 눌러 바꿀 수 있습니다.

기본 데이터 위치는 `%APPDATA%\app.bandmixer.mk2\library`이며, 설치 시 변경할 수 있습니다. 재설치 시 현재 경로를 기본값으로 표시합니다. 다른 경로를 선택하면 해당 폴더의 라이브러리를 사용하며, 기존 곡은 원래 위치에 보존하고 자동 이동하지 않습니다. 기존 곡을 새 위치에서 사용하려면 앱을 종료하고 `library.json`과 곡 폴더를 함께 복사한 뒤 새 위치를 선택하세요. 경로 설정은 `%APPDATA%\app.bandmixer.mk2\library-path.txt`에 보관합니다. 원본을 수정하지 않고 변환한 파트와 믹서 설정을 저장합니다. 요청 파일·작업 로그·임시 캐시는 앱 전용 AppData의 `jobs`에 저장하며 완료·실패·취소 시 정리합니다. 비정상 종료로 남은 작업 파일과 미완성 분리 폴더는 다음 실행 때 정리합니다. 곡이 길수록 분리 시간과 임시 저장 공간이 늘어납니다. 분리 엔진은 작업 중에만 실행되고 사용한 메모리는 프로세스 종료와 함께 해제됩니다. CPU 2스레드 제한은 적용하지 않습니다.

제거 화면에서 **앱 데이터 삭제 (AppData 외부의 저장 폴더는 보존)**를 선택하면 Roaming/Local AppData의 앱 전용 폴더까지 삭제합니다. AppData 외부에 지정한 라이브러리 폴더는 삭제하지 않습니다. 선택하지 않으면 완료된 곡과 경로 설정을 보존하며 작업 임시 파일은 정리합니다. 공용 WebView2와 직접 내려받은 설치 패키지는 제거 대상이 아닙니다.

업데이트할 때는 앱을 종료하고 새 설치 파일을 기존 설치 위치에 실행합니다. 이전 GPU 런타임은 CPU 런타임으로 교체해 불필요한 CUDA 파일이 남지 않게 합니다. AppData의 곡·설정은 보존합니다. 기존 GPU 배포 ZIP과 압축 해제한 설치 패키지는 업데이트 후 직접 삭제할 수 있습니다.

## 개발·빌드

이 문서의 명령은 `pc/` 폴더에서 실행합니다. 루트에서 시작했다면 먼저 `Set-Location pc`를 실행합니다. SDK와 Python 가상환경은 상위 폴더의 `.tools/`와 `.venv/`에 유지합니다.

필수 개발 도구: Node.js 22.12 이상, Rust MSVC, Visual Studio C++ x64 빌드 도구 및 Windows SDK, Python 3.12. 사용자 실행에는 이 개발 도구들이 필요하지 않습니다.

현재 작업 폴더의 `../.tools/cargo`, `../.tools/rustup`, `../.venv`는 이 PC에서 준비한 개발 환경입니다. 다른 개발 PC에서는 저장소 루트에서 Python 3.12로 `.venv`를 생성하고 `separation/requirements.txt`를 설치합니다. 검증한 전체 Python 버전 목록은 `separation/requirements-lock.txt`, npm·Cargo 버전은 각각 잠금 파일에 기록되어 있습니다.

```powershell
npm.cmd ci
..\.venv\Scripts\python.exe -m pip install -r separation\requirements.txt
..\.venv\Scripts\python.exe -B scripts\export-demucs-onnx.py
..\.venv\Scripts\python.exe -B scripts\verify-demucs-parity.py
..\.venv\Scripts\python.exe -B scripts\prepare-runtime.py
.\scripts\dev.ps1
```

빌드용 Python/PyTorch와 원본 `955717e8-8726e21a.th`는 모델 변환·비교 검증에만 사용합니다. 새 환경은 기존 고정 requirements와 모델 준비 기록을 참고해 원본 가중치를 확보하고, `separation/native-dependencies.json`의 원본 해시를 확인합니다. export 후 ONNX 해시가 고정 값과 다르면 준비 스크립트가 거부하므로 변환 환경·차이를 조사해야 합니다. 임의로 해시를 바꿔 통과시키지 않습니다.

`prepare-runtime.py`는 ORT 1.17.1 헤더/DLL과 yt-dlp 2026.10.21을 고정 해시로 검증하고 모델을 배치합니다. miniaudio·SoundTouch·FFmpeg은 `scripts/setup-native.ps1`로 먼저 준비합니다. `.tools/`, `.venv/`, `artifacts/` 및 원본 모델은 보존하지만 새 설치 번들에는 명시된 실행 파일·ONNX·DLL만 포함합니다. 일반 Python·PyTorch·audio-separator·원본 .th는 동봉하지 않습니다. standalone yt-dlp 내부의 Python은 별도입니다.

네이티브 비교 검사는 저장소 루트에서 `python pc/scripts/build-native-demucs.py`, `python pc/scripts/generate-dsp-vectors.py`, `pc/artifacts/test_dsp_standalone.exe`, `python pc/scripts/verify-native-parity.py` 순으로 실행합니다. 실제 앱 실행 파일 경로는 빌드 후 `python pc/scripts/test-native-worker.py`로 확인합니다.

```powershell
.\scripts\dev.ps1 -Package
```

`-Package`는 고정 모델·ORT·다운로드 도구 해시와 자원 목록을 검사한 뒤 단일 오프라인 설치 EXE를 생성합니다. 새 파일명은 `Build/BandMixer Mk2_<version>_x64-setup-native-<시각>.exe`이며 기존 설치 파일은 덮어쓰지 않습니다. 설치 시 외부 ZIP을 압축 해제하는 PowerShell 프로세스는 사용하지 않습니다. 설치 폴더의 앱 전용 런타임만 교체하며 기존 라이브러리는 보존합니다.

## 책임 경계

- TypeScript 화면은 사용자 입력과 상태 표시를 담당합니다. PCM은 UI로 전달하지 않습니다.
- Rust가 라이브러리 단일 저장, 곡 ID가 포함된 설정 저장, 분리 작업의 단일 실행·취소·종료를 담당합니다. 앱은 한 인스턴스만 실행됩니다.
- miniaudio 생산 스레드가 곡의 4/6파트를 같은 샘플 위치로 스트리밍·혼합하고 SoundTouch로 tempo를 처리합니다. 출력 콜백은 고정 크기 링 버퍼만 읽습니다.
- 네이티브 작업 프로세스는 JSON 요청 파일 하나를 받아 실행한 뒤 종료합니다. stdout JSONL 이벤트는 `active`, `stage`, `detail`, `progress`이며, 알 수 없는 진행률은 `null`입니다. 실제 로그는 stderr로 분리합니다.
- 분리 중간 결과는 `.pending-*` 폴더에 두고 해당 파트 수의 결과 길이·채널·샘플레이트를 검증한 뒤 라이브러리에 공개합니다. 취소·정상 종료에서는 worker 트리와 임시 결과를 정리합니다. 강제 전원 종료 후 남은 `.pending-*`는 완료 곡으로 등록되지 않습니다.

향후 모바일은 화면·라이브러리·네이티브 재생 경계를 재사용할 수 있습니다. 모바일 단독 추론과 모바일 패키지는 구현하지 않았습니다.

## 검증 기록

이미 실행한 결과와 한계는 `VALIDATION.md`에 있습니다. 용량 정리로 기존 `artifacts`의 로그·화면 캡처·테스트 임시 결과는 삭제했습니다. 추가 자동 기능 테스트와 성능 측정은 사용자가 요청할 때만 실행합니다. 실제 음악의 분리 품질과 출력 청취는 수동 확인이 필요합니다. 테스트 신호의 수치 검증을 음악 청취 검증으로 간주하지 않습니다.

서드파티 라이선스와 DLL 교체 안내는 `THIRD_PARTY_NOTICES.md` 및 설치 폴더의 `resources/licenses`에 있습니다.

## 패치 노트 작성

변경 이력은 [PATCH_NOTES.md](PATCH_NOTES.md)에 기록합니다. 기능을 수정하면 먼저 `미배포 변경`에 내용과 검증 범위를 작성하고, 버전을 올릴 때 해당 내용을 새 버전 항목으로 옮깁니다. 설치 파일 생성·검증 전에는 배포 완료로 기록하지 않습니다.

`node scripts/check-patch-notes.mjs`로 독립 검사합니다. `npm run build`의 prebuild와 설치 패키지 사전 검사에서도 실행합니다. package.json·Tauri 버전이 일치하고 `## 버전 — ` 항목이 정확히 하나 있어야 합니다. 버전 변경 시 기존 Cargo 버전·잠금 파일도 정상 버전 관리 절차에 따라 맞춥니다.

네이티브 전환의 실제 빌드·설치 파일 생성 여부는 `VALIDATION.md`의 2026-10-24 기록을 확인합니다. 완료 유튜브 캐시는 라이브러리 루트의 `.downloads/<videoID>`에 저장하며 실패·취소·재실행 뒤 재사용하고 등록 성공 후 제거합니다. 부분 파일과 무결성 불일치 캐시는 재사용하지 않습니다. 기존 완료 곡은 캐시 정리 대상이 아닙니다.

## 4/6스템과 사용자 테마

라이브러리의 분리 모델 선택은 새 작업에 적용됩니다. 기존 곡의 파트 수는 바뀌지 않으며 유튜브 대기열은 등록 당시 설정으로 재시도·재개합니다. 6스템 믹서는 2열×3행입니다. 테마 선택창은 분리 설정과 관계없이 6파트 색을 표시합니다. 테마 제작에서 기준 테마, 이름, 대표색과 6파트의 #RRGGBB를 지정합니다. 배경·글자색은 기준 테마를 따르고 4스템 나머지는 기타·피아노 색을 혼합합니다. 사용자 테마는 이 앱의 localStorage에 저장하며 다른 PC로 자동 동기화하지 않습니다.

새 환경의 6스템 가중치는 공식 `https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th`를 `src-tauri/resources/models/`에 준비하고, 고정 SHA를 확인한 뒤 `..\.venv\Scripts\python.exe -B scripts/export-demucs-onnx.py --stems 6`으로 변환합니다. `prepare-runtime.py`와 릴리스 검사는 두 모델을 모두 검증합니다. 원본 가중치·Python은 설치 번들에서 제외합니다. 기존 4스템 변환 산출물은 덮어쓰지 않습니다.

기본 구동 검사 이후의 상세 확인은 [USER_VALIDATION_6STEM.md](USER_VALIDATION_6STEM.md)를 따릅니다. 이 체크리스트는 에이전트가 반복 실행할 자동 검사 목록이 아닙니다.

6스템 곡을 저장한 라이브러리는 이전 4파트 전용 앱에서 읽지 못할 수 있습니다. 이번 앱은 기존 4스템 라이브러리를 그대로 읽으며 기존 음원 파일을 일괄 변환하지 않습니다.

## PC 0.4.1

4스템 스타일과 OTHER 기타 아이콘을 유지하며, 6스템에는 같은 크기의 글꼴·음량 버튼과 파형 OTHER 아이콘을 사용합니다. 6스템 OTHER의 0/50/100% 버튼도 해당 파트색을 따릅니다. 사용자 테마 제작에서는 대표색·배경색·6파트 색을 HEX 또는 색 선택기로 지정할 수 있습니다. 완료된 대기열은 화면에서 숨깁니다. 사용자 확인은 [USER_VALIDATION_0.4.1.md](USER_VALIDATION_0.4.1.md)를 따릅니다.
