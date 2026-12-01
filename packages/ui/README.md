# @baro/ui

공용 React 컴포넌트, 시맨틱 토큰, 로고 SVG를 제공합니다.

```tsx
import { Button, Surface } from '@baro/ui';

<Surface data-baro-theme="system">
  <Button variant="solid">임시 저장</Button>
</Surface>
```

앱의 Tailwind CSS 진입점에 다음을 추가합니다.

```css
@import "tailwindcss";
@import "@baro/ui/tailwind.css";
```

컴포넌트의 레이아웃·상태·전환은 TSX에서 Tailwind 유틸리티로 작성하고, 외부 `className`은 `cn`으로 병합합니다. `tailwind.css`는 공용 토큰, 표면 계산, 접근성 기본 규칙, 키프레임을 불러옵니다.

테마는 `light`, `dark`, `system` 중 하나를 사용합니다. 포털로 열리는 `Dialog`에는 같은 테마를 전달합니다.

원본은 [`creno-va/baro`의 `packages/ui`](https://github.com/creno-va/baro/tree/67c85e10efb86e2e830186a009660a4781dd6ffc/packages/ui)입니다. TeamPlanet 적용 기준은 [디자인 시스템 문서](../../docs/DESIGN_SYSTEM.md)에서 확인할 수 있습니다.
