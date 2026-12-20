'use client';

import { BulletCheckPageView } from './page-view';

import { useMemo, useState } from 'react';

import { PLACEHOLDER, analyzeBullets } from './analysis';

export function useBulletCheckPageSourceState() {
  const [text, setText] = useState(PLACEHOLDER);

  const bullets = useMemo(() => analyzeBullets(text), [text]);

  const avg =
    bullets.length === 0
      ? 0
      : Math.round(bullets.reduce((s, b) => s + b.score, 0) / bullets.length);

  return { text, setText, bullets, avg };
}

export default function BulletCheckPage() {
  return <BulletCheckPageView {...useBulletCheckPageSourceState()} />;
}
