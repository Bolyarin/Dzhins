import { Alert, Box, Button, Group, Modal, Slider, Stack, Text } from "@mantine/core";
import { useState } from "react";
import Cropper from "react-easy-crop";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { mediaUrls, type Crop } from "../../api/media";
import { centredSquare, cropFromArea } from "./crop";

/** The picture to cut a profile photo out of. */
export interface CropSubject {
  key: string;
  width: number | null;
  height: number | null;
  /** The crop to start from (when changing an existing profile photo). */
  crop?: Crop;
}

interface PhotoCropperProps {
  subject: CropSubject | null;
  onClose: () => void;
  /** Saves the crop; the window closes when it resolves. */
  onSave: (crop: Crop) => Promise<void>;
}

/** Cuts a square profile photo out of a picture: move and zoom the frame (spec 5.1). */
export function PhotoCropper({ subject, onClose, onSave }: PhotoCropperProps) {
  const { t } = useTranslation();
  return (
    <Modal opened={subject !== null} onClose={onClose} size="lg" title={t("photo.cropTitle")}>
      {subject && <CropperBody subject={subject} onClose={onClose} onSave={onSave} />}
    </Modal>
  );
}

function CropperBody({
  subject,
  onClose,
  onSave,
}: {
  subject: CropSubject;
  onClose: () => void;
  onSave: (crop: Crop) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [crop, setCrop] = useState<Crop>(
    () => subject.crop ?? centredSquare(subject.width, subject.height),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const initial = subject.crop;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(crop);
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Stack>
      <Box
        pos="relative"
        h={360}
        style={{ borderRadius: "var(--mantine-radius-sm)", overflow: "hidden" }}
      >
        <Cropper
          image={mediaUrls.view(subject.key)}
          crop={position}
          zoom={zoom}
          maxZoom={8}
          aspect={1}
          cropShape="round"
          showGrid={false}
          onCropChange={setPosition}
          onZoomChange={setZoom}
          onCropComplete={(area) => setCrop(cropFromArea(area))}
          initialCroppedAreaPercentages={
            initial && {
              x: initial.x / 100,
              y: initial.y / 100,
              width: initial.width / 100,
              height: initial.height / 100,
            }
          }
        />
      </Box>
      <Stack gap={4}>
        <Text size="sm">{t("photo.zoom")}</Text>
        <Slider
          min={1}
          max={8}
          step={0.05}
          value={zoom}
          onChange={setZoom}
          label={null}
          aria-label={t("photo.zoom")}
        />
      </Stack>
      <Text size="xs" c="dimmed">
        {t("photo.cropHint")}
      </Text>
      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose} disabled={busy}>
          {t("person.cancel")}
        </Button>
        <Button onClick={() => void save()} loading={busy}>
          {t("person.save")}
        </Button>
      </Group>
    </Stack>
  );
}
