import { Logo } from '@/components/Logo';

export default function Footer() {
  return (
    <footer className="border-t border-line bg-paper">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-sm text-ink-soft sm:px-6 lg:px-8">
        <Logo className="h-4 w-auto text-ink" />
        <span>Power Plant Control</span>
        <span className="ml-auto">© {new Date().getFullYear()} PPC</span>
      </div>
    </footer>
  );
}
