-- Media dapat diunggah sebelum di-attach ke Content (contentId null sementara).
ALTER TABLE "content_media" ALTER COLUMN "contentId" DROP NOT NULL;
