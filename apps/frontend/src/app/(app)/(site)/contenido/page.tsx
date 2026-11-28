import { ContenidoComponent } from '@gitroom/frontend/components/contenido/contenido.component';
export const dynamic = 'force-dynamic';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Contenido — Postiz CNS',
  description: 'Cerebro de contenido, planes y guiones por cliente',
};

export default async function ContenidoPage() {
  return <ContenidoComponent />;
}
