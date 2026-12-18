import type { Metadata } from 'next';
import { QuestionsPage } from '../../../reader/QuestionsPage';

export const metadata: Metadata = { title: 'Forecasting questions' };

// The questions of the newest week that has any.
export default function Questions() {
  return <QuestionsPage />;
}
