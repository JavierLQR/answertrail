import { Progress } from '@/components/ui/progress';

/** "Subiendo… 40%" con su barra, mientras dura una subida directa a S3. */
export function UploadProgress({ progress }: { progress: number | null }) {
  if (progress === null) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm">Subiendo… {progress}%</span>
      <Progress value={progress} />
    </div>
  );
}
