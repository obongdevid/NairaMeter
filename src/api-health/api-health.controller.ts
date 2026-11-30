import { Controller } from '@nestjs/common';

@Controller('api-health')
export class ApiHealthController {
    live(): string{
        return "server active"
    }
}
