export type SecretaryMood = 'normal' | 'urgent' | 'happy';

export const SECRETARY = {
  nameKo: '서아',
  titleKo: '전담 수석 비서',
  userHonorific: '대표님',
  portraits: {
    normal: '/assets/secretary/normal.jpg',
    urgent: '/assets/secretary/urgent.jpg',
    happy: '/assets/secretary/happy.jpg',
  } satisfies Record<SecretaryMood, string>,
} as const;
