-- Account-Künstler (1 pro Konto), Dev-Künstler, Playlist-Sichtbarkeit (bestehende bleiben privat)
-- CreateEnum
CREATE TYPE "PlaylistVisibility" AS ENUM ('PRIVATE', 'PUBLIC');

-- AlterTable
ALTER TABLE "Artist" ADD COLUMN     "isDevArtist" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ownerUserId" UUID;

-- AlterTable
ALTER TABLE "Playlist" ADD COLUMN     "visibility" "PlaylistVisibility" NOT NULL DEFAULT 'PRIVATE';

-- CreateIndex
CREATE UNIQUE INDEX "Artist_ownerUserId_key" ON "Artist"("ownerUserId");

-- AddForeignKey
ALTER TABLE "Artist" ADD CONSTRAINT "Artist_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


