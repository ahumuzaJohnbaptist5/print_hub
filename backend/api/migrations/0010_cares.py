import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('api', '0009_worker_queues'), migrations.swappable_dependency(settings.AUTH_USER_MODEL)]

    operations = [
        migrations.CreateModel(name='CareSettings', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('title', models.CharField(default='PrintHub Cares', max_length=80)),
            ('tagline', models.CharField(default='Helping children in Kabale believe in their dreams through education.', max_length=200)),
            ('story', models.TextField(blank=True)),
            ('learners_reached', models.PositiveIntegerField(default=0)),
            ('schools_reached', models.PositiveIntegerField(default=0)),
            ('contact_phone', models.CharField(blank=True, max_length=20)),
            ('updated_at', models.DateTimeField(auto_now=True)),
        ]),
        migrations.CreateModel(name='CareSchool', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(max_length=120)),
            ('place', models.CharField(blank=True, max_length=120)),
            ('pupils', models.PositiveIntegerField(default=0)),
            ('needs', models.CharField(blank=True, max_length=300)),
            ('goal', models.DecimalField(decimal_places=2, default=0, max_digits=12)),
            ('active', models.BooleanField(default=True)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
        ], options={'ordering': ['name']}),
        migrations.CreateModel(name='CareDonation', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(blank=True, max_length=80)),
            ('anonymous', models.BooleanField(default=False)),
            ('amount', models.DecimalField(decimal_places=2, max_digits=12)),
            ('source', models.CharField(default='donate', max_length=10)),
            ('method', models.CharField(max_length=10)),
            ('phone', models.CharField(blank=True, max_length=20)),
            ('transaction_id', models.CharField(blank=True, max_length=100)),
            ('transaction_message', models.TextField(blank=True)),
            ('order_id', models.PositiveIntegerField(blank=True, null=True)),
            ('status', models.CharField(db_index=True, default='pending', max_length=10)),
            ('note', models.CharField(blank=True, max_length=200)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
            ('decided_at', models.DateTimeField(blank=True, null=True)),
            ('school', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='donations', to='api.careschool')),
            ('user', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL)),
        ], options={'ordering': ['-created_at', '-id']}),
        migrations.CreateModel(name='CareSpend', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('spent_on', models.DateField()),
            ('amount', models.DecimalField(decimal_places=2, max_digits=12)),
            ('category', models.CharField(default='other', max_length=12)),
            ('description', models.CharField(max_length=200)),
            ('receipt', models.CharField(blank=True, max_length=200)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
            ('recorded_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL)),
            ('school', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='spends', to='api.careschool')),
        ], options={'ordering': ['-spent_on', '-id']}),
        migrations.CreateModel(name='CareVolunteer', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(max_length=80)),
            ('phone', models.CharField(max_length=20)),
            ('email', models.CharField(blank=True, max_length=120)),
            ('message', models.CharField(blank=True, max_length=300)),
            ('status', models.CharField(default='new', max_length=10)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
            ('user', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL)),
        ], options={'ordering': ['-created_at']}),
    ]
