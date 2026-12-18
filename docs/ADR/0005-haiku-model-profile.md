# ADR-0005 · Claude Haiku 5.5 모델 프로필 전환

Status: 2026-12-18 저장소 관리자 지시(#113)에 따른 개발 v1. 실제 유료 호출 품질 검증·학생 고지 개정 완료를 뜻하지 않는다. [ADR-0003](0003-rubric-model-profile.md)의 `qwen-pilot-v1` 모델·공급자 결정을 대체하고, 루브릭·수정 루프·전송 범위 결정은 그대로 따른다.

## 결정

- `haiku-pilot-v1`: A/B/C 모두 `anthropic/claude-haiku-5.5`를 OpenRouter의 `google-vertex/global` 경로로 별도 호출한다. 같은 모델의 역할 분리이며 모델 다양성·다수결 검증으로 표현하지 않는다.
- provider `only:["google-vertex/global"]`, `allow_fallbacks:false`, `require_parameters:true`, `data_collection:"deny"`, `zdr:true`. 경로가 없으면 실패하고 다른 모델·공급자로 자동 우회하지 않는다. 앱 자체 비용 상한은 두지 않는다.
- generation 영수증은 모델 `anthropic/claude-haiku-5.5` 또는 canonical `anthropic/claude-haiku-5.5-20261007`, 공급자 `Google`일 때만 받는다.
- reasoning은 계속 끈다(`reasoning.enabled:false`). 프롬프트 버전은 `communication-prompts-v1`을 유지하고, 검토 프롬프트에서 특정 모델 이름만 뺐다.
- 실행 스냅샷은 `haiku-chunks-v1`(context 1,000,000)으로 고정한다. chunk 크기(`maxTextBytes` 48,000, chunk당 이미지 1개)는 바꾸지 않았다.
- `qwen-pilot-v1`로 만든 실행의 스냅샷·결과·영수증은 계속 읽힌다. 진행 중이던 Qwen 실행은 설정 모델과 스냅샷이 달라 `CONFIG_INVALID`로 멈추며, 한 실행 안에서 모델을 섞지 않는다.
- Claude 구조화 출력은 `minLength`·`maxLength`·`minimum`·`maximum`·`exclusiveMinimum` 등을 지원하지 않고 400을 반환한다. 모델에 보내는 스키마에서만 이 제약을 빼고(`structuredOutputSchema`), 서버의 zod 검증은 원래 제약을 모두 적용한다.

## 공식 정보 확인 — 2026-12-18 공개 metadata

[OpenRouter 모델 카탈로그](https://openrouter.ai/api/v1/models)의 `anthropic/claude-haiku-5.5`: 입력 text+image+file, context 1,000,000, `response_format`/`structured_outputs`/`reasoning` 지원, 가격 입력 **$0.10**, 출력 **$0.50 / 100만 토큰**(`qwen/qwen3.5-9b` 대비 출력 약 4배). 가격·가용성은 바뀔 수 있다.

[OpenRouter ZDR endpoint 목록](https://openrouter.ai/api/v1/endpoints/zdr)에서 Haiku 5.5의 ZDR 경로는 `google-vertex/global`과 `amazon-bedrock`이다. Bedrock 경로는 `structured_outputs`를 표시하지 않아 `require_parameters:true`와 맞지 않는다. Anthropic 직접 경로는 이 목록에 없다. [Claude 구조화 출력 문서](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)에서 JSON Schema 제한을 확인했다.

## 남은 한계와 시작 전 확인

- 실제 유료 호출로 한국어 스레드·이미지·구조화 출력 안정성·인용 정합성을 검증하지 않았다. [모델 교체 검증 체크리스트](../AI_ORCHESTRATION.md#모델-교체-검증-체크리스트)는 실제 자료 전송 전에 수행한다.
- generation metadata의 `provider_name`이 `Google`이라는 점은 공개 endpoint 목록 기준이다. 첫 실제 호출에서 다르면 `PROVIDER_POLICY`로 멈추며, 확인 후 프로필을 고친다.
- 처리 공급자가 DeepInfra에서 Google(Vertex, `global` 지역)로 바뀐다. 실제 학생 자료로 분석하기 전에 운영자가 동의서·고지의 처리 공급자·지역 문구를 개정하고, OpenRouter 계정의 prompt/output logging 비활성화를 다시 확인한다.
