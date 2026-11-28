import { BibliotecaComponent } from '@gitroom/frontend/components/biblioteca/biblioteca.component';
export const dynamic = 'force-dynamic';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Biblioteca — Postiz CNS',
  description: 'Fotos y videos: subir, editar, subtitular y recortar en clips',
};

export default async function BibliotecaPage() {
  return <BibliotecaComponent />;
}
