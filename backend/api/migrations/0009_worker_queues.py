from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0008_outbox_bcc'),
    ]

    operations = [
        migrations.AddField(model_name='outboxemail', name='tries', field=models.PositiveSmallIntegerField(default=0)),
        migrations.AddField(model_name='outboxemail', name='error', field=models.CharField(blank=True, max_length=200)),
        migrations.CreateModel(
            name='WhatsAppQueue',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('phone', models.CharField(max_length=20)),
                ('text', models.TextField()),
                ('status', models.CharField(db_index=True, default='pending', max_length=8)),
                ('tries', models.PositiveSmallIntegerField(default=0)),
                ('error', models.CharField(blank=True, max_length=200)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('claimed_at', models.DateTimeField(blank=True, null=True)),
                ('sent_at', models.DateTimeField(blank=True, null=True)),
            ],
            options={'ordering': ['id']},
        ),
    ]
