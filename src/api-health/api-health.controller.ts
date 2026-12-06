import { Controller, Get, Logger } from '@nestjs/common';
import { Public } from 'src/auth/public.decorator';

@Controller('api-health')
export class ApiHealthController {
    private readonly logger = new Logger('ApiHealth')
    @Public()
    @Get()
    live(): {success:boolean, data: string} {
        this.logger.log('Ping received!')
        return {
            "success": true,
            "data": "Server is Up"
        }
    }
}
