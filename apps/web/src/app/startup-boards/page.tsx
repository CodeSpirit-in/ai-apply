import { redirect } from 'next/navigation';

export default function StartupBoardsRedirectPage() {
  redirect('/discover?tab=vc-boards');
}
