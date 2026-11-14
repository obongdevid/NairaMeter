import 'dotenv/config'; // must run before modules read process.env at import time
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { allowedOrigins } from './common/cors';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.enableCors({
    origin: allowedOrigins(),
    allowedHeaders: ['Content-Type', 'x-user-id'],
  });
  app.enableShutdownHooks(); // clean disconnects on Render redeploys
  // Render injects PORT and requires binding to 0.0.0.0.
  await app.listen(process.env.PORT ?? 3009, '0.0.0.0');
}
bootstrap();
